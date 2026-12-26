-- Delivery has its own tables. Appointments, slots and customer preferences are read only.
create table public.ns_broadcasts (
  id uuid primary key default gen_random_uuid(),
  audience text not null check (audience in ('all','upcoming','tomorrow')),
  title text not null check (length(btrim(title)) between 1 and 70),
  body text not null check (length(btrim(body)) between 1 and 1500),
  link text not null check (link in ('book','mine','none')),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  stopped_at timestamptz
);
create table public.ns_deliveries (
  broadcast uuid references public.ns_broadcasts(id) on delete cascade,
  recipient text check (recipient ~ '^[1-9][0-9]{0,18}$'),
  state text not null default 'waiting' check (state in ('waiting','sending','sent','failed','skipped','unknown')),
  ready_at timestamptz not null default now(),
  attempts int not null default 0,
  primary key (broadcast,recipient)
);
create index ns_due on public.ns_deliveries(ready_at) where state='waiting';
alter table public.ns_broadcasts enable row level security;
alter table public.ns_deliveries enable row level security;
revoke all on public.ns_broadcasts,public.ns_deliveries from public,anon,authenticated;
grant select,insert,update,delete on public.ns_broadcasts,public.ns_deliveries to service_role;

-- Only positive private chat IDs. Never treat a website phone number as a Telegram ID.
create function public.ns_audience(master_id text) returns table (
  recipient text, upcoming boolean, tomorrow boolean, quiet boolean
) language sql stable security invoker set search_path='' as $$
  with people as (
    select id from public.ns_clients
    union select chat_id from public.appointments
  ), visits as (
    select a.chat_id, bool_or(true) as upcoming,
      bool_or((s.slot_time at time zone 'Europe/Moscow')::date =
        (now() at time zone 'Europe/Moscow')::date + 1) as tomorrow
    from public.appointments a join public.slots s on s.id=a.slot_id
    where a.status='confirmed' and s.slot_time>now()
    group by a.chat_id
  )
  select p.id, coalesce(v.upcoming,false), coalesce(v.tomorrow,false),
    coalesce(c.preferences->>'quiet','true') <> 'false'
  from people p left join visits v on v.chat_id=p.id left join public.ns_clients c on c.id=p.id
  where p.id ~ '^[1-9][0-9]{0,18}$' and p.id<>master_id
    and coalesce(c.preferences->>'announcements','true') <> 'false'
    and coalesce(c.profile->>'tag','0') <> '4'
$$;

create function public.ns_mail_status(master_id text) returns jsonb
language sql stable security invoker set search_path='' as $$
  select jsonb_build_object(
    'counts',(select jsonb_build_array(count(*),count(*) filter(where upcoming),count(*) filter(where tomorrow))
      from public.ns_audience(master_id)),
    'history',coalesce((select jsonb_agg(row_to_json(h) order by h.sent_at desc) from (
      select b.id,b.title,b.sent_at,b.stopped_at,b.audience,count(*) as total,
        count(*) filter(where d.state='sent') as sent,
        count(*) filter(where d.state='waiting') as waiting,
        count(*) filter(where d.state='sending') as sending,
        count(*) filter(where d.state='failed') as failed,
        count(*) filter(where d.state='unknown') as unknown,
        count(*) filter(where d.state='skipped') as skipped
      from public.ns_broadcasts b join public.ns_deliveries d on d.broadcast=b.id
      where b.sent_at is not null group by b.id order by b.sent_at desc limit 10
    ) h),'[]'::jsonb))
$$;

-- Freeze the audience and body at preview. Confirmation can only activate that exact draft.
create function public.ns_mail_preview(master_id text, segment text, heading text, msg text, target text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare draft uuid; n int;
begin
  delete from public.ns_broadcasts where sent_at is null and created_at<now()-interval '30 minutes';
  insert into public.ns_broadcasts(audience,title,body,link) values(segment,heading,msg,target) returning id into draft;
  insert into public.ns_deliveries (broadcast,recipient)
    select draft,a.recipient from public.ns_audience(master_id) a
    where segment='all' or (segment='upcoming' and a.upcoming) or (segment='tomorrow' and a.tomorrow);
  get diagnostics n = row_count;
  return jsonb_build_object('id',draft,'count',n);
end $$;

create function public.ns_mail_confirm(draft uuid) returns boolean
language plpgsql security invoker set search_path='' as $$
declare b public.ns_broadcasts;
begin
  perform pg_advisory_xact_lock(725620);
  select * into b from public.ns_broadcasts where id=draft for update;
  if not found or b.stopped_at is not null then return false; end if;
  if b.sent_at is not null then return true; end if;
  if b.created_at<now()-interval '15 minutes'
    or not exists(select from public.ns_deliveries where broadcast=draft)
    or exists(select from public.ns_broadcasts where sent_at>now()-interval '1 minute'
        and (title,body,audience,link)=(b.title,b.body,b.audience,b.link))
  then return false; end if;
  update public.ns_broadcasts set sent_at=now() where id=draft;
  return true;
end $$;

create function public.ns_mail_stop(draft uuid) returns void
language plpgsql security invoker set search_path='' as $$
begin
  perform pg_advisory_xact_lock(725620);
  update public.ns_broadcasts set stopped_at=now() where id=draft and sent_at is not null;
  update public.ns_deliveries set state='skipped' where broadcast=draft and state='waiting';
end $$;

-- A network timeout can mean Telegram accepted a send. Never blindly replay uncertain sends.
create function public.ns_mail_batch(master_id text)
returns table (broadcast uuid,recipient text,attempts int,title text,body text,link text)
language plpgsql security invoker set search_path='' as $$
begin
  perform pg_advisory_xact_lock(725620);
  update public.ns_deliveries d set state='unknown'
    where d.state='sending' and d.ready_at<now()-interval '5 minutes';
  update public.ns_deliveries d set state='skipped' from public.ns_broadcasts b
    where d.broadcast=b.id and b.stopped_at is not null and d.state='waiting';
  if not exists(select from public.ns_deliveries d join public.ns_broadcasts b on b.id=d.broadcast
    where d.state='waiting' and d.ready_at<=now() and b.sent_at is not null and b.stopped_at is null) then return; end if;
  -- Skip unsubscribed, restricted and no longer relevant recipients, including after a booking change.
  with audience as materialized (select * from public.ns_audience(master_id))
  update public.ns_deliveries d set state='skipped' from public.ns_broadcasts b
    where d.broadcast=b.id and b.sent_at is not null and d.state='waiting' and
      (b.stopped_at is not null or b.sent_at<now()-interval '24 hours'
        or (b.audience='tomorrow' and (b.created_at at time zone 'Europe/Moscow')::date<>(now() at time zone 'Europe/Moscow')::date)
        or not exists(select from audience a where a.recipient=d.recipient and
          (b.audience='all' or (b.audience='upcoming' and a.upcoming) or (b.audience='tomorrow' and a.tomorrow))));
  return query
    with due as (
      select d.broadcast,d.recipient from public.ns_deliveries d
      join public.ns_broadcasts b on b.id=d.broadcast
      left join public.ns_clients c on c.id=d.recipient
      where d.state='waiting' and d.ready_at<=now() and b.sent_at is not null and b.stopped_at is null
        and (coalesce(c.preferences->>'quiet','true')='false'
             or extract(hour from now() at time zone 'Europe/Moscow') between 9 and 21)
      order by b.sent_at,d.recipient limit 24 for update of d skip locked
    ), claimed as (
      update public.ns_deliveries d set state='sending',ready_at=now(),attempts=d.attempts+1
      from due q where (d.broadcast,d.recipient)=(q.broadcast,q.recipient)
      returning d.broadcast,d.recipient,d.attempts
    )
    select q.broadcast,q.recipient,q.attempts,b.title,b.body,b.link
    from claimed q join public.ns_broadcasts b on b.id=q.broadcast;
end $$;
do $$ declare fn regprocedure;
begin
  for fn in select oid::regprocedure from pg_proc where pronamespace='public'::regnamespace
    and proname in ('ns_audience','ns_mail_status','ns_mail_preview','ns_mail_confirm','ns_mail_stop','ns_mail_batch') loop
    execute format('revoke execute on function %s from public,anon,authenticated',fn);
    execute format('grant execute on function %s to service_role',fn);
  end loop;
end $$;
notify pgrst,'reload schema';
