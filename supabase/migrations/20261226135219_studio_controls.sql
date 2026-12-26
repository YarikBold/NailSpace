-- Private data is reachable only through the verified Telegram webhook.
create table public.ns_settings (key text primary key, value jsonb not null);
insert into public.ns_settings values
 ('channel','{"handle":"@nailspacelip","pending":true}'),
 ('rules','{"inviteRate":10,"stampRate":15,"loyaltyOn":true,"goal":6}');
create table public.ns_clients (
 id text primary key, code uuid unique not null default gen_random_uuid(),
 profile jsonb not null default '{}', preferences jsonb not null default '{}',
 inviter text references public.ns_clients(id), phone text, invited_at timestamptz,
 check(inviter<>id)
);
create unique index ns_phone_idx on public.ns_clients(phone) where phone is not null;
create table public.ns_rewards (
 id uuid primary key default gen_random_uuid(), owner text not null references public.ns_clients(id),
 guest text unique references public.ns_clients(id), source uuid not null,
 rate integer not null check(rate between 1 and 50), goal integer not null default 0,
 status text not null default 'pending' check(status in ('pending','ready','denied','locked','used')),
 decision_at timestamptz, created_at timestamptz default now(), unique(owner,source),
 check(guest<>owner)
);
create index ns_rewards_owner on public.ns_rewards(owner,status);
create table public.ns_expenses (id uuid primary key default gen_random_uuid(), label text not null,
 sum int not null check(sum>0), created_at timestamptz default now());
create table public.ns_breaks(id uuid primary key default gen_random_uuid(), starts timestamptz unique not null,
 duration integer not null check(duration between 1 and 1440));
create table public.ns_files(id uuid primary key default gen_random_uuid(), appointment_id uuid not null references public.appointments(id) on delete cascade, kind text not null, path text not null);
create index ns_files_visit on public.ns_files(appointment_id);
alter table public.slots add column hot jsonb;
alter table public.appointments add column ns_minutes integer, add column ns_payment jsonb, add column ns_quote jsonb,
 add column ns_bonus uuid references public.ns_rewards(id),add column ns_master_reminded boolean not null default false;
create unique index ns_bonus_once on public.appointments(ns_bonus) where status<>'canceled';
alter table public.portfolio_photos add column service_id uuid references public.services(id);
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('nailspace-private','nailspace-private',false,10485760,array['image/jpeg','image/webp','image/png']);
do $$ declare t text;
begin
 foreach t in array array['ns_settings','ns_clients','ns_rewards','ns_expenses','ns_breaks','ns_files'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select,insert,update,delete on public.%I to service_role',t);
 end loop;
end $$;

-- A single studio has one chair. Serialize starts, breaks and moves, including legacy chat writes.
create function public.ns_check_time() returns trigger language plpgsql security invoker set search_path='' as $$
declare at_time timestamptz; len int;
begin
 if new.status='canceled' then return new; end if;
 perform pg_advisory_xact_lock(725612);
 select slot_time into strict at_time from public.slots where id=new.slot_id;
 len:=coalesce(new.ns_minutes,(select round(duration_hours*60)::int from public.services
    where name=new.service order by is_active desc limit 1),120);
 if len<1 or at_time+make_interval(mins=>len) > ((at_time at time zone 'Europe/Moscow')::date+1)::timestamp at time zone 'Europe/Moscow'
 or exists(select 1 from public.appointments a join public.slots s on s.id=a.slot_id
 where a.id<>new.id and a.status<>'canceled' and s.slot_time<at_time+make_interval(mins=>len)
 and s.slot_time+make_interval(mins=>coalesce(a.ns_minutes,150))>at_time)
 or exists(select from public.ns_breaks b where b.starts<at_time+make_interval(mins=>len) and b.starts+make_interval(mins=>b.duration)>at_time)
 then raise exception 'NS_CONFLICT'; end if;
 new.ns_minutes:=len;
 return new;
end $$;
create trigger ns_time before insert or update of slot_id on public.appointments for each row execute function public.ns_check_time();

create function public.ns_schedule(p_changes jsonb, p_add jsonb, p_remove jsonb) returns void language plpgsql security invoker set search_path='' as $$
declare c jsonb; t timestamptz; n int;
begin
 perform pg_advisory_xact_lock(725612);
 delete from public.ns_breaks where id in (select value::uuid from jsonb_array_elements_text(p_remove));
 for c in select value from jsonb_array_elements(p_add) loop
   t:=(c->>'time')::timestamptz;n:=(c->>'duration')::int;
   if exists(select from public.appointments a join public.slots s on s.id=a.slot_id
    where a.status<>'canceled' and s.slot_time<t+make_interval(mins=>n) and s.slot_time+make_interval(mins=>coalesce(a.ns_minutes,150))>t)
    or exists(select from public.ns_breaks b where b.starts<t+make_interval(mins=>n) and b.starts+make_interval(mins=>b.duration)>t)
    then raise exception 'NS_CONFLICT';end if;
   insert into public.ns_breaks(starts,duration) values(t,n);
 end loop;
 for c in select value from jsonb_array_elements(p_changes) loop
   t:=(c->>'time')::timestamptz;
   if t<=now() then raise exception 'NS_CONFLICT'; end if;
   if c->>'id' is null then
     insert into public.slots(slot_time,status,hot) values(t,c->>'status',c->'hot');
   else
     update public.slots set status=c->>'status',hot=c->'hot'
       where id=(c->>'id')::uuid and slot_time=t and status=c->>'was' and status<>'booked'
       and hot is not distinct from c->'oldHot';
     if not found then raise exception 'NS_CONFLICT'; end if;
   end if;
 end loop;
end $$;

create function public.ns_reserve(p jsonb) returns public.appointments language plpgsql security invoker set search_path='' as $$
declare w public.slots; svc public.services; a public.appointments; reward public.ns_rewards;
 h jsonb; pay jsonb; low numeric; high numeric; uid text:=p->>'chat'; cid text:=coalesce(uid,p->>'person'); advance numeric; obj jsonb;
begin
 perform pg_advisory_xact_lock(725612);
 select * into strict svc from public.services where id=(p->>'service')::uuid and is_active;
 if coalesce((select (profile->>'tag')::int=4 from public.ns_clients where id=cid),false) and not (p->>'manual')::boolean then raise exception 'NS_RESTRICTED';end if;
 select * into w from public.slots where id=(p->>'slot')::uuid and status='available' and slot_time>now() for update;
 if not found then raise exception 'NS_CONFLICT';end if;
 h:=w.hot;
 if p->>'reward' is not null then
   if h is not null or (select value->>'loyaltyOn' from public.ns_settings where key='rules')='false' then raise exception 'NS_REWARD';end if;
   update public.ns_rewards set status='locked' where id=(p->>'reward')::uuid and owner=uid and status='ready' returning * into reward;
   if not found then raise exception 'NS_REWARD'; end if;
   h:=jsonb_build_object('v',reward.rate,'up',0,'unit',0);
 end if;
 low:=svc.price_min;high:=coalesce(svc.price_max,low);
 if h is not null then
   low:=low+(case when h->>'up'='1' then 1 else -1 end)*case when h->>'unit'='1' then (h->>'v')::numeric else round(low*(h->>'v')::numeric/100) end;
   high:=high+(case when h->>'up'='1' then 1 else -1 end)*case when h->>'unit'='1' then (h->>'v')::numeric else round(high*(h->>'v')::numeric/100) end;
 end if;
 if low<=0 or (p->>'min')::numeric<>low or (p->>'max')::numeric<>high then raise exception 'NS_PRICE';end if;
 if uid is not null and not (p->>'manual')::boolean then
   if exists(select from public.appointments where chat_id=uid and status='awaiting_payment') then raise exception 'NS_HOLD';end if;
   pay:=coalesce((select value from public.ns_settings where key='payment'),p->'defaultPay');
   advance:=least(low,(pay->>'amount')::numeric);
   if pay->>'details' is null or advance<=0 or advance<>(p->>'amount')::numeric then raise exception 'NS_PRICE';end if;
 end if;
 update public.slots set status='booked' where id=w.id;
 insert into public.appointments(slot_id,chat_id,client_name,phone,contact,service,comment,price,status,
 prepayment_amount,payment_expires_at,ns_minutes,ns_payment,ns_quote,ns_bonus)
 values(w.id,uid,p->>'name',p->>'phone',p->>'contact',svc.name,p->>'comment',low,
 case when advance is null then 'confirmed' else 'awaiting_payment' end,advance,
 case when advance is not null then now()+interval '30 minutes' end,round(svc.duration_hours*60),pay,
 jsonb_build_object('min',low,'max',high,'hot',h),reward.id) returning * into a;
 for obj in select value from jsonb_array_elements(p->'files') loop
   insert into public.ns_files(appointment_id,kind,path) values(a.id,'wish',obj#>>'{}');
 end loop;
 return a;
end $$;
create function public.ns_after_visit() returns trigger language plpgsql security invoker set search_path='' as $$
declare c public.ns_clients; inviter public.ns_clients; r jsonb; n int; goal_n int;
begin
 if new.status=old.status or new.status not in ('canceled','completed') then return new; end if;
 if new.ns_bonus is not null then
   update public.ns_rewards set status=case when new.status='completed' then 'used' else 'ready' end where id=new.ns_bonus and status='locked';
 end if;
 if new.status<>'completed' or new.chat_id is null or new.price<=0 then return new;end if;
 select value into r from public.ns_settings where key='rules';
 if r->>'loyaltyOn'<>'true' then return new;end if;
 select * into c from public.ns_clients where id=new.chat_id for update;
 if not found then return new; end if;
 select count(*) into n from public.appointments where chat_id=c.id and status='completed' and price>0;
 if n=1 and c.inviter is not null and c.invited_at<=new.created_at and c.phone is not null then
   select * into inviter from public.ns_clients where id=c.inviter;
   if inviter.id<>c.id and inviter.phone is distinct from c.phone and inviter.inviter is distinct from c.id
    and not exists(select from public.appointments a where a.id<>new.id and a.created_at<c.invited_at
      and (a.chat_id=c.id or right(regexp_replace(a.phone,'[^0-9]','','g'),10)=c.phone)) then
    insert into public.ns_rewards(owner,guest,source,rate) values(c.inviter,c.id,new.id,
      coalesce((inviter.profile#>>'{personal,invite}')::int,(r->>'inviteRate')::int)) on conflict do nothing;
   end if;
 end if;
 goal_n:=(r->>'goal')::int;
 if n-(select coalesce(sum(goal),0) from public.ns_rewards where owner=c.id)>=goal_n then
   insert into public.ns_rewards(owner,source,rate,goal) values(c.id,new.id,
     coalesce((c.profile#>>'{personal,visits}')::int,(r->>'stampRate')::int),goal_n) on conflict do nothing;
 end if;
 return new;
end $$;
create trigger ns_after_visit after update of status on public.appointments for each row execute function public.ns_after_visit();

create function public.ns_adjust(p_id uuid,p_dest uuid,p_close boolean,p_slot uuid)
returns public.appointments language plpgsql security invoker set search_path='' as $$
declare a public.appointments;
begin
 perform pg_advisory_xact_lock(725612);
 select * into a from public.appointments where id=p_id and slot_id=p_slot and status in ('new','confirmed','awaiting_payment','payment_review') for update;
 if not found then raise exception 'NS_CONFLICT';end if;
 if p_dest is null then
   perform public.nailspace_cancel(p_id,null,false);
 elsif not public.nailspace_move_booking(p_id,p_dest,null) then raise exception 'NS_CONFLICT';
 else update public.appointments set ns_master_reminded=false where id=p_id;
 end if;
 if p_close then update public.slots set status='closed' where id=a.slot_id and status='available'; end if;
 return a;
end $$;

create function public.ns_decide(p_id uuid,p_accept boolean) returns public.ns_rewards language plpgsql security invoker set search_path='' as $$
declare r public.ns_rewards;
begin
 select * into r from public.ns_rewards where id=p_id and status='pending' for update;
 if not found then raise exception 'NS_REWARD';end if;
 if p_accept and (not exists(select from public.appointments where id=r.source and status='completed' and price>0)
 or not exists(select from public.ns_settings where key='rules' and value->>'loyaltyOn'='true')
 or (r.guest is not null and not exists(select from public.ns_clients c join public.ns_clients i on i.id=c.inviter
  where i.id=r.owner and c.id=r.guest and c.phone is not null and i.phone is not null and c.phone<>i.phone)))
 then raise exception 'NS_VERIFY';end if;
 update public.ns_rewards set status=case when p_accept then 'ready' else 'denied' end,decision_at=now() where id=p_id returning * into r;
 return r;
end $$;
create function public.ns_invite(p_id text,p_code uuid) returns boolean language plpgsql security invoker set search_path='' as $$
declare giver text;
begin
 perform pg_advisory_xact_lock(725612);
 select id into giver from public.ns_clients where code=p_code and id<>p_id and inviter is distinct from p_id;
 if not found or exists(select from public.appointments where chat_id=p_id)
 or not exists(select from public.ns_settings where key='rules' and value->>'loyaltyOn'='true') then return false;end if;
 insert into public.ns_clients(id,inviter,invited_at) values(p_id,giver,now())
 on conflict(id) do update set inviter=giver,invited_at=now() where ns_clients.inviter is null;
 return found;
end $$;
do $$ declare fn regprocedure;
begin
 for fn in select oid::regprocedure from pg_proc where pronamespace='public'::regnamespace and proname in
 ('ns_check_time','ns_after_visit','ns_schedule','ns_reserve','ns_adjust','ns_decide','ns_invite') loop
  execute format('revoke execute on function %s from public,anon,authenticated',fn);
  execute format('grant execute on function %s to service_role',fn);
 end loop;
end $$;
notify pgrst,'reload schema';
