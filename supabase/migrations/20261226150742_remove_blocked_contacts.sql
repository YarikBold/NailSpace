-- Legacy contacts are derived from appointments. Keep historical visits intact.
create table public.ns_removed_contacts (
  id text primary key check (id ~ '^[1-9][0-9]{0,18}$'),
  removed_at timestamptz not null default now()
);
alter table public.ns_removed_contacts enable row level security;
revoke all on public.ns_removed_contacts from public, anon, authenticated;
grant select on public.ns_removed_contacts to service_role;

create or replace function public.ns_audience(master_id text) returns table (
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
  where not exists(select from public.ns_removed_contacts removed where removed.id=p.id)
    and p.id ~ '^[1-9][0-9]{0,18}$' and p.id<>master_id
    and coalesce(c.preferences->>'announcements','true') <> 'false'
    and coalesce(c.profile->>'tag','0') <> '4'
$$;
