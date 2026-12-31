-- Keep only the most recent authenticated event per private chat. Compare the
-- timestamp first since Telegram can change the update_id sequence after idle time.
create table public.ns_contact_events (
  chat_id text primary key,
  event_time bigint not null,
  update_id bigint not null
);
alter table public.ns_contact_events enable row level security;
revoke all on public.ns_contact_events from public, anon, authenticated, service_role;

-- A returning subscriber without visits has no appointment to supply a display name.
alter table public.ns_clients add column restored_name text;

create function public.ns_contact_event(
  p_chat text, p_master text, p_event text, p_time bigint, p_update bigint, p_name text
) returns boolean language plpgsql security definer set search_path = '' as $$
declare restored boolean;
begin
  if p_chat is null or p_chat !~ '^[1-9][0-9]{0,18}$'
    or p_master is null or p_master !~ '^[1-9][0-9]{0,18}$' or p_chat = p_master
    or p_time is null or p_time <= 0 or p_update is null or p_update < 0
    or p_event is null or p_event not in ('start','block')
  then return false; end if;
  perform pg_advisory_xact_lock(725620);
  insert into public.ns_contact_events as last_event(chat_id,event_time,update_id)
    values(p_chat,p_time,p_update)
    on conflict(chat_id) do update set event_time=excluded.event_time, update_id=excluded.update_id
      where (last_event.event_time,last_event.update_id) < (excluded.event_time,excluded.update_id);
  if not found then return false; end if;

  if p_event='block' then
    -- Preserve Telegram's event time even if a network delay postpones this webhook.
    insert into public.ns_removed_contacts(id,removed_at) values(p_chat,to_timestamp(p_time))
      on conflict (id) do nothing;
    perform public.ns_block_contact(p_chat,p_master);
    return true;
  end if;

  -- Ignore a delayed command predating an exclusion recorded from a send failure.
  if exists(select from public.ns_removed_contacts where id=p_chat
            and date_trunc('second',removed_at) > to_timestamp(p_time))
  then return false; end if;
  delete from public.ns_removed_contacts where id=p_chat;
  restored := found;
  insert into public.ns_clients(id) values(p_chat) on conflict(id) do nothing;
  if restored then
    update public.ns_clients set restored_name=coalesce(nullif(left(btrim(p_name),120),''),'Клиент Telegram')
      where id=p_chat;
  end if;
  return true;
end $$;
revoke all on function public.ns_contact_event(text,text,text,bigint,bigint,text) from public,anon,authenticated;
grant execute on function public.ns_contact_event(text,text,text,bigint,bigint,text) to service_role;
notify pgrst,'reload schema';
