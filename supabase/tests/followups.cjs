// Standalone PostgreSQL fixture. Run with node and @electric-sql/pglite installed.
const { PGlite } = require('@electric-sql/pglite');
const fs = require('node:fs');
(async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role;
create table ns_clients(id text primary key,preferences jsonb);
create table ns_removed_contacts(id text primary key);
create table services(name text,duration_hours numeric,is_active boolean,sort_order int,created_at timestamptz);
create table slots(id uuid primary key default gen_random_uuid(),slot_time timestamptz);
create table appointment_photos(appointment_id uuid,kind text,file_id text);
create table appointments(id uuid primary key default gen_random_uuid(),slot_id uuid, chat_id text, client_name text,service text, ns_minutes integer,status text,review_rating integer,review_requested_at timestamptz,review_published_at timestamptz,review_approved boolean,review_text text);`);
    await db.exec(
      fs.readFileSync(
        require('node:path').join(__dirname, '../migrations/20261226204118_visit_followups.sql'),
        'utf8',
      ),
    );
    await db.exec(`-- Isolated database only. Every row below is synthetic.
begin;
insert into ns_clients(id,preferences)values ('998','{"quiet":false}'),('999','{"quiet":false}'),('997','{"quiet":false,"on":[true,true,true,true,true,false]}');
insert into services(name,duration_hours,is_active)values ('Short',1,true),('Long',3,true);
insert into slots(slot_time)values (now()-interval '120 minutes'),(now()-interval '4 hours'),(now()+interval '1 day');
insert into appointments(slot_id,chat_id,client_name,service,ns_minutes,status)
 select s.id,d.uid,'Test',d.name,d.mins,d.state from slots s cross join (values
 ('998','Short',null,'confirmed'),('998','Long',null,'confirmed'),
 ('998','Short',150,'confirmed'),('998','Long',90,'completed'),
 ('998','Short',30,'canceled'),('998','Short',30,'payment_review'),
 ('997','Short',60,'confirmed'),(null,'Short',60,'confirmed')
 )d(uid,name,mins,state) where s.slot_time=now()-interval '120 minutes';
do $$
declare n int; m int; client_id uuid; longer uuid;
begin
 select id into client_id from appointments where ns_minutes is null and service='Short';
 select id into longer from appointments where ns_minutes is null and service='Long';
 if public.nailspace_publish_review(longer,'998',5,'early',false,null) then raise exception 'early';end if;
 if public.nailspace_publish_review(client_id,'999',5,'wrong',false,null) then raise exception 'wrong owner';end if;
 select count(*) filter(where client_due),count(*) filter(where master_due) into n,m from ns_claim_followups('999');
 if n<>2 or m<>3 then raise exception 'bad timing or preferences % %',n,m;end if;
 if exists(select from ns_claim_followups('999')) then raise exception 'duplicate';end if;
 update appointments set status='completed' where id=client_id;
 if exists(select from ns_claim_followups('999')) then raise exception 'cash double sends';end if;
 if not public.nailspace_publish_review(client_id,'998',5,'ok',false,'test') then raise exception 'missing review';end if;
 if public.nailspace_publish_review(client_id,'998',1,'again',false,null) then raise exception 'duplicate review';end if;
 update appointments set slot_id=(select id from slots where slot_time>now()) where id=longer;
 if exists(select from ns_claim_followups('999')) then raise exception 'future';end if;
 update appointments set slot_id=(select id from slots where slot_time=now()-interval '4 hours') where id=longer;
 if not exists(select from ns_claim_followups('999') where id=longer and client_due and master_due) then raise exception 'rescheduled';end if;
 update appointments set slot_id=(select id from slots where slot_time>now()) where id=longer;
 if exists(select from appointments where id=longer and (ns_cash_requested_at is not null or review_requested_at is not null))then raise exception 'reset';end if;
end $$;
rollback;`);
    console.log('PASS isolated visit followups');
  } finally {
    await db.close();
  }
})().catch((e) => {
  console.error(e.message, e.where);
  process.exitCode = 1;
});
