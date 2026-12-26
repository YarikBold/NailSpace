-- Run only against an isolated test database.
begin;
insert into public.ns_clients(id,preferences) values
 ('101','{"quiet":false}'),('102','{"announcements":false}'),('103','{"quiet":false}'),
 ('104','{"quiet":false}'),('999','{}'),('site:123','{}');
update public.ns_clients set profile='{"tag":4}' where id='104';
do $$
declare m uuid; snap jsonb; n int;
begin
  if (public.ns_mail_status('999')->'counts'->>0)::int<>2 then raise exception 'Audience mismatch'; end if;
  snap:=public.ns_mail_preview('999','all','Title','Hello','book');
  m:=(snap->>'id')::uuid;
  if (snap->>'count')::int<>2 then raise exception 'Duplicate chat or did not filter';end if;
  if exists(select from public.ns_mail_batch('999')) then raise exception 'Draft was sent';end if;
  if not public.ns_mail_confirm(m) or not public.ns_mail_confirm(m) then raise exception 'Confirmation must be idempotent';end if;
  update public.ns_clients set preferences='{"announcements":false}' where id='103';
  insert into public.ns_clients(id) values ('105');
  select count(*) into n from public.ns_mail_batch('999');
  if n<>1 or not exists(select from public.ns_deliveries where broadcast=m and recipient='101' and state='sending') then raise exception 'Wrong recipients'; end if;
  if exists(select from public.ns_mail_batch('999')) then raise exception 'Claimed twice'; end if;
  update public.ns_deliveries set ready_at=now()-interval '10 minutes' where broadcast=m;
  perform public.ns_mail_batch('999');
  if public.ns_mail_status('999')#>>'{history,0,unknown}'<>'1' then raise exception 'Ambiguous status'; end if;
  m:=(public.ns_mail_preview('999','all','Other','Stop','none')->>'id')::uuid;
  perform public.ns_mail_confirm(m);
  perform public.ns_mail_stop(m);
  if exists(select from public.ns_mail_batch('999')) then raise exception 'Failed to stop';end if;
  insert into public.ns_removed_contacts(id) values ('101');
  if exists(select from public.ns_audience('999') where recipient='101') then raise exception 'Removed contact in audience'; end if;
  if not exists(select from public.ns_deliveries where recipient='101') then raise exception 'Delivery history lost'; end if;
end $$;
rollback;
