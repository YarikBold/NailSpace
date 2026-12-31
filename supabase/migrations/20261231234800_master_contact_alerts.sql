-- Save the Telegram identity with the last authenticated event for send failures
-- that only carry a chat ID. No visits, balances or mailing preferences change.
alter table public.ns_contact_events add column display_name text, add column username text;

create table public.ns_contact_alerts (
  id bigint generated always as identity primary key,
  chat_id text not null,
  blocked boolean not null,
  display_name text,
  username text,
  happened_at timestamptz not null,
  ready_at timestamptz not null default now(),
  claimed_at timestamptz,
  attempts integer not null default 0
);
alter table public.ns_contact_alerts enable row level security;
revoke all on public.ns_contact_alerts from public,anon,authenticated,service_role;
grant select,update,delete on public.ns_contact_alerts to service_role;

-- Serialize the state check, the existing transition and its notification.
-- A 403 and a membership webhook may describe the very same block.
create function public.ns_contact_change(
  p_chat text, p_master text, p_event text, p_time bigint, p_update bigint, p_name text, p_username text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  was_blocked boolean;
  blocked_now boolean;
  who text;
  nick text;
  saved_name text;
  saved_contact text;
begin
  if p_chat is null or p_chat !~ '^[1-9][0-9]{0,18}$'
    or p_master is null or p_master !~ '^[1-9][0-9]{0,18}$' or p_chat=p_master
  then return '{"accepted":false}'::jsonb; end if;
  perform pg_advisory_xact_lock(725620);
  was_blocked := exists(select from public.ns_removed_contacts where id=p_chat);
  if p_event='blocked_send' then
    perform public.ns_block_contact(p_chat,p_master);
    select display_name,username into who,nick from public.ns_contact_events where chat_id=p_chat;
  else
    if not public.ns_contact_event(p_chat,p_master,p_event,p_time,p_update,p_name)
    then return '{"accepted":false}'::jsonb; end if;
    who := nullif(left(btrim(p_name),120),'');
    nick := case when p_username ~ '^[A-Za-z0-9_]{1,32}$' then '@'||p_username end;
    update public.ns_contact_events set display_name=coalesce(who,display_name), username=nick
      where chat_id=p_chat;
  end if;
  blocked_now := exists(select from public.ns_removed_contacts where id=p_chat);
  if blocked_now = was_blocked then return '{"accepted":true,"notify":false}'::jsonb; end if;

  if who is null then
    select client_name,contact into saved_name,saved_contact from public.appointments
      where chat_id=p_chat order by created_at desc limit 1;
    who := nullif(left(btrim(saved_name),120),'');
    if nick is null and saved_contact ~ '^@[A-Za-z0-9_]{1,32}$' then nick := saved_contact; end if;
  end if;
  insert into public.ns_contact_alerts(chat_id,blocked,display_name,username,happened_at)
    values(p_chat,blocked_now,who,nick,case when p_event='blocked_send' then now() else to_timestamp(p_time) end);
  return '{"accepted":true,"notify":true}'::jsonb;
end $$;

-- Claim once even if a scheduled run overlaps an incoming webhook.
-- Preserve ordering for this chat when Telegram explicitly asks us to retry.
create function public.ns_claim_contact_alert() returns setof public.ns_contact_alerts
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.ns_contact_alerts where claimed_at < now() - interval '1 day';
  return query
    with due as (
      select a.id from public.ns_contact_alerts a
      where a.claimed_at is null and a.ready_at <= now()
        and not exists(select from public.ns_contact_alerts earlier where earlier.chat_id=a.chat_id
          and earlier.id<a.id and (earlier.claimed_at is null or earlier.claimed_at>now()-interval '1 minute'))
      order by a.id limit 1 for update of a skip locked
    )
    update public.ns_contact_alerts a set claimed_at=now(),attempts=a.attempts+1
      from due where a.id=due.id returning a.*;
end $$;

revoke all on function public.ns_contact_change(text,text,text,bigint,bigint,text,text) from public,anon,authenticated;
revoke all on function public.ns_claim_contact_alert() from public,anon,authenticated;
grant execute on function public.ns_contact_change(text,text,text,bigint,bigint,text,text) to service_role;
grant execute on function public.ns_claim_contact_alert() to service_role;
notify pgrst,'reload schema';
