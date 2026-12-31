-- Keep normal broadcasts in the daytime queue. A silent campaign can reach
-- clients with no saved preference at night, never override an explicit opt-in to quiet hours.
alter table public.ns_broadcasts add column silent boolean not null default false;

create function public.ns_mail_held(pref text, silent boolean, at_time timestamptz default now())
returns boolean language sql stable security invoker set search_path='' as $$
  select coalesce(pref <> 'false', not silent)
    and extract(hour from at_time at time zone 'Europe/Moscow') not between 9 and 21
$$;
revoke all on function public.ns_mail_held(text,boolean,timestamptz) from public,anon,authenticated;
grant execute on function public.ns_mail_held(text,boolean,timestamptz) to service_role;

create or replace function public.ns_mail_status(master_id text) returns jsonb
language sql stable security invoker set search_path='' as $$
  select jsonb_build_object(
    'counts',(select jsonb_build_array(count(*),count(*) filter(where upcoming),count(*) filter(where tomorrow))
      from public.ns_audience(master_id)),
    'history',coalesce((select jsonb_agg(row_to_json(h) order by h.sent_at desc) from (
      select b.id,b.title,b.sent_at,b.stopped_at,b.audience,b.silent,count(*) as total,
        count(*) filter(where d.state='waiting' and public.ns_mail_held(c.preferences->>'quiet', b.silent)) as held,
        count(*) filter(where d.state='sent') as sent,
        count(*) filter(where d.state='waiting') as waiting,
        count(*) filter(where d.state='sending') as sending,
        count(*) filter(where d.state='failed') as failed,
        count(*) filter(where d.state='unknown') as unknown,
        count(*) filter(where d.state='skipped') as skipped
      from public.ns_broadcasts b join public.ns_deliveries d on d.broadcast=b.id
      left join public.ns_clients c on c.id=d.recipient
      where b.sent_at is not null group by b.id order by b.sent_at desc limit 10
    ) h),'[]'::jsonb))
$$;

-- Freeze the audience and body at preview. Confirmation can only activate that exact draft.
drop function public.ns_mail_preview(text,text,text,text,text);
create function public.ns_mail_preview(master_id text, segment text, heading text, msg text, target text, silent_mode boolean default false)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare draft uuid; n int;
begin
  delete from public.ns_broadcasts where sent_at is null and created_at<now()-interval '30 minutes';
  insert into public.ns_broadcasts(audience,title,body,link,silent) values(segment,heading,msg,target,silent_mode) returning id into draft;
  insert into public.ns_deliveries (broadcast,recipient)
    select draft,a.recipient from public.ns_audience(master_id) a
    where segment='all' or (segment='upcoming' and a.upcoming) or (segment='tomorrow' and a.tomorrow);
  get diagnostics n = row_count;
  return jsonb_build_object('id',draft,'count',n,'held',(
    select count(*) from public.ns_deliveries d left join public.ns_clients c on c.id=d.recipient
    where d.broadcast=draft and public.ns_mail_held(c.preferences->>'quiet', silent_mode)
  ));
end $$;

revoke all on function public.ns_mail_preview(text,text,text,text,text,boolean) from public,anon,authenticated;
grant execute on function public.ns_mail_preview(text,text,text,text,text,boolean) to service_role;

drop function public.ns_mail_batch(text);
create function public.ns_mail_batch(master_id text)
returns table (broadcast uuid,recipient text,attempts int,title text,body text,link text,silent boolean)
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
        and not public.ns_mail_held(c.preferences->>'quiet', b.silent)
      order by b.sent_at,d.recipient limit 24 for update of d skip locked
    ), claimed as (
      update public.ns_deliveries d set state='sending',ready_at=now(),attempts=d.attempts+1
      from due q where (d.broadcast,d.recipient)=(q.broadcast,q.recipient)
      returning d.broadcast,d.recipient,d.attempts
    )
    select q.broadcast,q.recipient,q.attempts,b.title,b.body,b.link,b.silent
    from claimed q join public.ns_broadcasts b on b.id=q.broadcast;
end $$;
revoke all on function public.ns_mail_batch(text) from public,anon,authenticated;
grant execute on function public.ns_mail_batch(text) to service_role;
notify pgrst,'reload schema';
