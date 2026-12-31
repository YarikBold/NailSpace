// Run against an in-memory PostgreSQL database with @electric-sql/pglite.
const { PGlite } = require('@electric-sql/pglite');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
(async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role;
      create table ns_clients(id text primary key,preferences jsonb,profile jsonb);
      create table slots(id uuid primary key,slot_time timestamptz);
      create table appointments(slot_id uuid,chat_id text,status text);`);
    for (const migration of ['20261226143300_client_broadcasts', '20261226150742_remove_blocked_contacts', '20261231211500_broadcast_quiet_hours']) {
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
    console.log('Broadcast queue tests passed');
  } finally { await db.close(); }
})().catch(err => { console.error(err.message, err.where); process.exitCode = 1; });
