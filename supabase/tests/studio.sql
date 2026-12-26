-- Integration smoke test for an isolated database with NailSpace migrations.
-- All writes, including the fixture configuration, are rolled back.
begin;
update public.ns_settings set value='{"inviteRate":10,"stampRate":15,"loyaltyOn":true,"goal":6}' where key='rules';
insert into public.ns_settings(key,value) values ('payment','{"amount":200,"details":"test"}')
on conflict (key) do update set value=excluded.value;
do $$ declare a public.appointments;v public.services;slot uuid;slot2 uuid;bonus uuid; booking jsonb;begin
 select * into v from public.services where is_active and price_min>=250 and duration_hours between 1 and 5 limit 1;
 if v.id is null then raise exception 'Seed an active service before running this test'; end if;
 perform public.ns_schedule('[{"time":"2080-12-10T10:17:00+03:00","status":"available"}]','[]','[]');
 select id into strict slot from public.slots where slot_time='2080-12-10 10:17+03';
 perform public.ns_schedule(jsonb_build_array(jsonb_build_object('id',slot,'time','2080-12-10 10:17+03','was','available','status','closed')),'[]','[]');
 perform public.ns_schedule(jsonb_build_array(jsonb_build_object('id',slot,'time','2080-12-10 10:17+03','was','closed','status','available')),'[]','[]');
 insert into public.slots(slot_time,status) values('2080-12-10 17:17+03','available') returning id into slot2;
 insert into public.ns_clients(id,phone) values('test1','0000000001'),('test2','0000000002');
 perform public.ns_invite('test2',(select code from public.ns_clients where id='test1'));
 booking:=jsonb_build_object('service',v.id,'slot',slot,'chat','test2','manual',true,'phone','Telegram','name','test','min',v.price_min,'max',v.price_max);
 a:=public.ns_reserve(booking);
 begin
   perform public.ns_schedule(jsonb_build_array(jsonb_build_object('id',slot,'time','2080-12-10 10:17+03','was','available','status','closed')),'[]','[]');
   raise exception 'Stale changes overwrote a booking';
 exception when raise_exception then if sqlerrm<>'NS_CONFLICT' then raise;end if;
 end;
 begin
   perform public.ns_schedule('[]','[{"time":"2080-12-10T10:30:00+03:00","duration":15}]','[]');
   raise exception 'Break overlaps a visit';
 exception when raise_exception then if sqlerrm<>'NS_CONFLICT' then raise;end if;
 end;
 update public.appointments set status='completed',completed_at=now() where id=a.id;
 select id into strict bonus from public.ns_rewards where source=a.id;
 perform public.ns_decide(bonus,true);
 booking:=booking||jsonb_build_object('slot',slot2,'chat','test1','manual',false,'min',v.price_min-round(v.price_min*.1),'max',v.price_max-round(v.price_max*.1),'reward',bonus,'amount',200,'defaultPay',jsonb_build_object('amount',200,'details','test'));
 a:=public.ns_reserve(booking);
 if a.status<>'awaiting_payment' or a.prepayment_amount<>200 then raise exception 'Missing prepayment';end if;
 perform public.nailspace_cancel(a.id,'test1',false);
 if not exists(select from public.ns_rewards where id=bonus and status='ready') then raise exception 'Missing reward';end if;
 a:=public.ns_reserve(booking);
 perform public.nailspace_payment(a.id,'test1');
 perform public.nailspace_payment(a.id,null);
 update public.appointments set status='completed',completed_at=now() where id=a.id and status='confirmed';
 if not exists(select from public.ns_rewards where id=bonus and status='used') then raise exception 'Unspent';end if;
end $$;
rollback;
