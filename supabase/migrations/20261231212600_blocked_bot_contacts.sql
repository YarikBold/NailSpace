-- Directory membership is separate from bookings, payments and referral records.
-- Called only by the authenticated webhook or after an explicit Telegram rejection.
create function public.ns_block_contact(p_chat text, p_master text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_chat is null or p_chat !~ '^[1-9][0-9]{0,18}$'
    or p_master is null or p_master !~ '^[1-9][0-9]{0,18}$' or p_chat = p_master
  then return; end if;
  perform pg_advisory_xact_lock(725620);
  insert into public.ns_removed_contacts (id) values (p_chat) on conflict (id) do nothing;
  update public.ns_deliveries set state='skipped'
    where recipient=p_chat and state='waiting';
end $$;
revoke all on function public.ns_block_contact(text,text) from public,anon,authenticated;
grant execute on function public.ns_block_contact(text,text) to service_role;
notify pgrst,'reload schema';
