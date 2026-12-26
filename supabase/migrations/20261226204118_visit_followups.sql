-- Appointments booked before duration snapshots use the active price list.
alter table public.appointments add column ns_cash_requested_at timestamptz;
create function public.ns_visit_end(start_at timestamptz, minutes integer, label text)
returns timestamptz language sql stable security invoker set search_path='' as $$
 select start_at + make_interval(mins=>coalesce(minutes,(
   select round(duration_hours*60)::int from public.services
   where name=label order by is_active desc, sort_order, created_at limit 1
 ),150))
$$;

create view public.ns_reviewable with (security_invoker=true) as
 select a.id,a.chat_id,a.service,a.review_rating,a.review_text,s.slot_time
 from public.appointments a join public.slots s on s.id=a.slot_id
 where a.review_published_at is null and a.review_approved is not false
 and (a.status='completed' or (a.status='confirmed'
    and public.ns_visit_end(s.slot_time,a.ns_minutes,a.service)<=now()));

create or replace function public.nailspace_publish_review(
  p_id uuid, p_chat_id text, p_rating integer, p_text text, p_keep_text boolean, p_photo text
)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  update public.appointments a
  set review_rating = p_rating,
      review_text = case when p_keep_text then a.review_text else nullif(p_text, '') end,
      review_approved = true,
      review_published_at = now()
  where a.id = p_id and a.chat_id = p_chat_id and p_rating between 1 and 5
    and a.review_published_at is null and a.review_approved is not false
    and (a.status = 'completed' or (a.status = 'confirmed' and exists (
      select 1 from public.slots s where s.id = a.slot_id and public.ns_visit_end(s.slot_time,a.ns_minutes,a.service) <= now()
    )));
  if not found then
    return false;
  end if;
  if p_photo is not null then
    delete from public.appointment_photos where appointment_id = p_id and kind = 'review';
    insert into public.appointment_photos (appointment_id, kind, file_id) values (p_id, 'review', p_photo);
  end if;
  return true;
end;
$$;


-- Both destinations are claimed independently. Concurrent workers skip rows held by another run.
create function public.ns_claim_followups(p_master text)
returns table(id uuid,slot_id uuid,chat_id text,client_name text,service text,
  slot_time timestamptz,client_due boolean,master_due boolean,claimed_at timestamptz)
language sql volatile security invoker set search_path='' as $$
 with due as materialized (
   select a.id,s.slot_time,
     (a.chat_id ~ '^[1-9][0-9]{0,18}$' and a.chat_id<>p_master and r.id is null
       and a.review_requested_at is null and a.review_published_at is null
       and a.review_rating is null and a.review_approved is not false
       and (c.preferences#>>'{on,5}') is distinct from 'false'
       and (c.preferences->>'quiet'='false' or daytime.ok)) is true as send_client,
     (a.status='confirmed' and a.ns_cash_requested_at is null
       and (m.preferences->>'cashReminder') is distinct from 'false'
       and (m.preferences->>'quiet'='false' or daytime.ok)) is true as send_master
   from public.appointments a join public.slots s on s.id=a.slot_id
   left join public.ns_clients c on c.id=a.chat_id
   left join public.ns_clients m on m.id=p_master
   left join public.ns_removed_contacts r on r.id=a.chat_id
   cross join (select extract(hour from now() at time zone 'Europe/Moscow') between 9 and 21 as ok) daytime
   where a.status in ('confirmed','completed')
     and s.slot_time between now()-interval '48 hours' and now()
     and public.ns_visit_end(s.slot_time,a.ns_minutes,a.service) between now()-interval '24 hours' and now()
   order by s.slot_time
   for update of a skip locked
 ), batch as (
   select * from due where send_client or send_master limit 12
 )
 update public.appointments a set
   review_requested_at=case when b.send_client then now() else a.review_requested_at end,
   ns_cash_requested_at=case when b.send_master then now() else a.ns_cash_requested_at end
 from batch b where a.id=b.id
 returning a.id,a.slot_id,a.chat_id,a.client_name,a.service,b.slot_time,b.send_client,b.send_master,now()
$$;

create function public.ns_reset_followups() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  new.ns_cash_requested_at:=null;
  if new.review_published_at is null then new.review_requested_at:=null; end if;
  return new;
end $$;
create trigger ns_reset_followups before update of slot_id on public.appointments
 for each row when (new.slot_id is distinct from old.slot_id) execute function public.ns_reset_followups();

revoke all on public.ns_reviewable from public,anon,authenticated;
grant select on public.ns_reviewable to service_role;
revoke all on function public.ns_visit_end(timestamptz,integer,text), public.ns_claim_followups(text),
 public.ns_reset_followups() from public,anon,authenticated;
grant execute on function public.ns_visit_end(timestamptz,integer,text), public.ns_claim_followups(text)
 to service_role;
