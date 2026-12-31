// Run against an in-memory PostgreSQL database with @electric-sql/pglite.
const { PGlite } = require('@electric-sql/pglite');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
(async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      create table ns_clients(id text primary key,preferences jsonb,profile jsonb);
      create table slots(id uuid primary key,slot_time timestamptz);
      create table appointments(slot_id uuid,chat_id text,status text,client_name text,contact text,created_at timestamptz default now());`);
    for (const migration of ['20261226143300_client_broadcasts', '20261226150742_remove_blocked_contacts', '20261231211500_broadcast_quiet_hours', '20261231212600_blocked_bot_contacts', '20261231234400_restart_bot_contact', '20261231234800_master_contact_alerts']) {
      await db.exec(fs.readFileSync(path.join(__dirname, '../migrations', migration + '.sql'), 'utf8'));
    }
    await db.exec(fs.readFileSync(path.join(__dirname, 'broadcasts.sql'), 'utf8'));
    const flag = async (pref, silent, time) => (await db.query(
      "select ns_mail_held($1, $2, $3::timestamptz) as held", [pref, silent, '2027-01-01 ' + time + '+03']
    )).rows[0].held;
    assert.equal(await flag(null, false, '22:00'), true);
    assert.equal(await flag(null, false, '08:59'), true);
    assert.equal(await flag(null, false, '09:00'), false);
    assert.equal(await flag(null, true, '00:12'), false);
    assert.equal(await flag('true', true, '00:12'), true);
    assert.equal(await flag('false', false, '00:12'), false);
    await db.exec(`insert into ns_clients(id) values ('101'), ('102');
      update ns_clients set preferences='{"announcements":false}' where id='102';
      select ns_mail_confirm((ns_mail_preview('999','all','Happy New Year','Hello','book',true)->>'id')::uuid);`);
    const status = (await db.query("select ns_mail_status('999') as stats")).rows[0].stats.history[0];
    assert.equal(status.held, 0);
    assert.equal(status.silent, true);
    assert.deepEqual((await db.query("select recipient,silent from ns_mail_batch('999')")).rows, [{recipient:'101', silent:true}]);
    assert.equal((await db.query("select * from ns_mail_batch('999')")).rows.length, 0);
    await db.exec(`update ns_deliveries set state='sent' where recipient='101';
      alter table appointments add column price numeric;
      insert into appointments(chat_id,status,price) values
        ('101','completed',1250), ('101','confirmed',900), ('103','completed',1000);
      select ns_mail_confirm((ns_mail_preview('999','all','Next','Test','none',true)->>'id')::uuid);`);
    const snapshot = async () => (await db.query('select * from appointments order by chat_id,status')).rows;
    const before = await snapshot();
    await db.exec(`set role service_role;
      select ns_block_contact('101','999'), ns_block_contact('999','999');
      select ns_block_contact('101','999'), ns_block_contact('-10','999');
      reset role;`);
    assert.deepEqual((await db.query("select id from ns_removed_contacts")).rows,[{id:'101'}]);
    assert.deepEqual((await db.query("select recipient from ns_audience('999')")).rows,[{recipient:'103'}]);
    assert.deepEqual((await db.query("select state from ns_deliveries where recipient='101' order by state")).rows,
      [{state:'sent'},{state:'skipped'}]);
    assert.deepEqual((await db.query("select recipient from ns_mail_batch('999')")).rows,[{recipient:'103'}]);
    assert.deepEqual(await snapshot(),before);
    assert.equal((await db.query("select sum(price) as total from appointments where status='completed'")).rows[0].total,'2250');
    assert.equal((await db.query("select has_function_privilege('anon','ns_block_contact(text,text)','execute') as allowed")).rows[0].allowed,false);
    await db.exec(`alter table ns_clients add column code uuid default gen_random_uuid();
      update ns_clients set profile='{"personal":{"rate":15},"note":"existing"}' where id='101';`);
    const profile = async () => (await db.query("select id,profile,preferences,code from ns_clients where id='101'")).rows;
    const card = await profile();
    const history = async () => (await db.query("select * from ns_deliveries order by broadcast,recipient")).rows;
    const sent = await history();
    const now = Math.floor(Date.now()/1000) + 10;
    const event = async (id,kind,seq,at=now) => {
      await db.exec('set role service_role');
      try {
        return (await db.query("select ns_contact_event($1,'999',$2,$3,$4,'Анна') as ok",
          [id,kind,at,seq])).rows[0].ok;
      } finally { await db.exec('reset role'); }
    };
    const audience = async () => (await db.query("select recipient from ns_audience('999') order by recipient")).rows.map(r=>r.recipient);
    assert.equal(await event('101','start',1,now-300),false);
    assert.deepEqual(await audience(),['103']);
    assert.equal(await event('101','start',2),true);
    assert.equal(await event('101','start',2),false);
    assert.equal(await event('101','start',3),true);
    assert.deepEqual(await profile(),card);
    assert.deepEqual(await audience(),['101','103']);
    assert.equal(await event('101','block',4),true);
    assert.equal(await event('101','start',3),false);
    assert.deepEqual(await audience(),['103']);
    assert.equal(await event('101','start',5),true);
    assert.equal(await event('101','block',4),false);
    // Opt-outs stay opted out, and legacy appointments may predate the CRM.
    for (const id of ['102','103']) {
      assert.equal(await event(id,'block',6),true);
      assert.equal(await event(id,'start',7),true);
      assert.equal(await event(id,'start',8),true);
    }
    assert.equal(await event('999','start',9),false);
    assert.deepEqual(await audience(),['101','103']);
    assert.equal((await db.query('select count(*) as n from ns_clients')).rows[0].n,3);
    assert.equal((await db.query('select count(*) as n from ns_removed_contacts')).rows[0].n,0);
    assert.deepEqual(await history(),sent);
    assert.deepEqual(await snapshot(),before);
    assert.deepEqual(await profile(),card);
    assert.equal((await db.query("select has_function_privilege('authenticated','ns_contact_event(text,text,text,bigint,bigint,text)','execute') as allowed")).rows[0].allowed,false);
    assert.equal((await db.query("select ns_mail_preview('999','all','Future','Test','none',true)->>'count' as n")).rows[0].n,'2');
    const change = async (id,kind,seq,name=null,username=null) => (await db.query(
      "select ns_contact_change($1,'999',$2,$3,$4,$5,$6) as result",
      [id,kind,now+1,seq,name,username])).rows[0].result;
    const claim = async () => (await db.query('select * from ns_claim_contact_alert()')).rows;
    await db.exec("insert into appointments(chat_id,client_name,contact) values ('111','Мария','@maria')");
    await db.exec('set role service_role');
    assert.equal((await change('999','block',10)).accepted,false);
    assert.equal((await change('110','start',10,'Анна','anna')).notify,false);
    assert.deepEqual(await claim(),[]);
    assert.equal((await change('110','block',11,'Анна','anna')).notify,true);
    assert.equal((await change('110','block',11,'Анна','anna')).accepted,false);
    assert.equal((await change('110','blocked_send',null)).notify,false);
    assert.equal((await change('110','start',12,'Анна','anna_new')).notify,true);
    assert.equal((await change('110','start',13,'Анна','anna_new')).notify,false);
    const [blocked] = await claim();
    assert.equal(blocked.display_name,'Анна');
    assert.equal(blocked.username,'@anna');
    assert.equal(blocked.blocked,true);
    assert.deepEqual(await claim(),[]);
    await db.query('delete from ns_contact_alerts where id=$1',[blocked.id]);
    const [back] = await claim();
    assert.equal(back.blocked,false);
    assert.equal(back.username,'@anna_new');
    assert.equal((await change('111','blocked_send',null)).notify,true);
    assert.equal((await change('111','block',14,'Мария','maria')).notify,false);
    const [legacy] = await claim();
    assert.equal(legacy.display_name,'Мария');
    assert.equal(legacy.username,'@maria');
    assert.deepEqual(await claim(),[]);
    await db.exec('reset role');
    assert.equal((await db.query("select has_function_privilege('anon','ns_claim_contact_alert()','execute') as allowed")).rows[0].allowed,false);
    console.log('Broadcast, contact history and master notification tests passed');
  } finally { await db.close(); }
})().catch(err => { console.error(err.message, err.where); process.exitCode = 1; });
