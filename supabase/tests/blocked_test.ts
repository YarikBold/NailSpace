// Offline only. Run with dummy Supabase and Telegram environment variables.
import {
  BOT_TOKEN,
  deliverContactAlerts,
  handleClientStart,
  handleMembership,
  MASTER_CHAT_ID,
  tg,
} from '../functions/telegram_webhook/telegram.ts';
import { deliver } from '../functions/telegram_webhook/broadcast.ts';

function expect(ok: boolean) {
  if (!ok) throw new Error('Unexpected blocked contact result');
}

Deno.test('Private blocks and exact send rejections archive a contact, never a master or group', async () => {
  const prior = globalThis.fetch;
  const ids: string[] = [];
  let reason = 'Forbidden: bot was blocked by the user';
  let code = 403;
  const event = {
    date: 1798751000,
    chat: { type: 'private', id: 101 },
    new_chat_member: { status: 'kicked', user: { is_bot: true, id: BOT_TOKEN.split(':')[0] } },
  };
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith('/rpc/ns_contact_change')) {
      const body = JSON.parse(String(init?.body));
      expect(body.p_master === MASTER_CHAT_ID);
      expect((body.p_event === 'block' && body.p_update === 42) || body.p_event === 'blocked_send');
      ids.push(body.p_chat);
      return Response.json({ accepted: true, notify: false });
    }
    expect(url.endsWith('/sendMessage'));
    return Response.json({ ok: false, error_code: code, description: reason }, { status: code });
  };
  try {
    await handleMembership({ ...event, chat: { type: 'group', id: 101 } }, 42);
    await handleMembership({ ...event, chat: { type: 'private', id: MASTER_CHAT_ID } }, 42);
    await handleMembership({ ...event, new_chat_member: { ...event.new_chat_member, status: 'member' } }, 42);
    await handleMembership({
      ...event,
      new_chat_member: { ...event.new_chat_member, user: { id: 'other', is_bot: true } },
    }, 42);
    expect(ids.length === 0);
    await handleMembership(event, 42);
    expect(ids.join() === '101');
    for (const chat_id of [MASTER_CHAT_ID, -100, '@channel', 'site:123', '102']) {
      const res = await tg('sendMessage', { chat_id });
      expect(res.error_code === 403);
    }
    code = 400;
    await tg('sendMessage', { chat_id: 103 });
    code = 403;
    reason = 'Forbidden: user is deactivated';
    await tg('sendMessage', { chat_id: 104 });
    reason = "Forbidden: bot can't initiate conversation with a user";
    await tg('sendMessage', { chat_id: 105 });
    expect(ids.join() === '101,102');
  } finally {
    globalThis.fetch = prior;
  }
});

Deno.test('Only a private start from the client can restore that same Telegram ID', async () => {
  const prior = globalThis.fetch;
  const message = {
    text: '/start',
    date: 1798751100,
    chat: { type: 'private', id: 101 },
    from: { id: 101, is_bot: false, first_name: 'Анна' },
  };
  let calls = 0;
  globalThis.fetch = async (input, init) => {
    expect(String(input).endsWith('/rpc/ns_contact_change'));
    const body = JSON.parse(String(init?.body));
    expect(body.p_event === 'start' && body.p_chat === '101' && body.p_master === MASTER_CHAT_ID);
    expect(body.p_name === 'Анна' && body.p_time === message.date && body.p_update === 43);
    return Response.json({ accepted: ++calls === 1, notify: false });
  };
  try {
    for (
      const change of [
        { chat: { type: 'group', id: 101 } },
        { from: { ...message.from, id: 102 } },
        { forward_origin: {} },
        { from: { ...message.from, is_bot: true } },
        { date: 0 },
        { chat: { type: 'private', id: MASTER_CHAT_ID }, from: { ...message.from, id: MASTER_CHAT_ID } },
      ]
    ) {
      expect(!await handleClientStart({ ...message, ...change }, 43));
    }
    expect(calls === 0);
    expect(await handleClientStart(message, 43));
    expect(!await handleClientStart(message, 43));
  } finally {
    globalThis.fetch = prior;
  }
});

Deno.test('Block and return alerts go to the master only, escape names, and support absent usernames', async () => {
  const prior = globalThis.fetch;
  const sent: any[] = [];
  const changes: any[] = [];
  const base = { chat_id: '101', attempts: 1, happened_at: '2026-12-31T21:15:00Z' };
  const queue = [
    { ...base, id: 1, blocked: true, display_name: 'Анна <A> & Б', username: '@anna' },
    { ...base, id: 2, blocked: false, display_name: 'Анна', username: null },
    { ...base, id: 3, blocked: false, display_name: null, username: null },
  ];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/rpc/ns_claim_contact_alert')) return Response.json(queue.splice(0, 1));
    if (url.pathname.endsWith('/ns_contact_alerts')) {
      changes.push([
        init?.method,
        url.searchParams.get('id'),
        init?.body ? JSON.parse(String(init.body)) : null,
      ]);
      return new Response(null, { status: 204 });
    }
    expect(url.pathname.endsWith('/sendMessage'));
    sent.push(JSON.parse(String(init?.body)));
    if (sent.length === 3) {
      return Response.json({ ok: false, error_code: 429, parameters: { retry_after: 120 } }, { status: 429 });
    }
    return Response.json({ ok: true });
  };
  try {
    const now = Date.now();
    await deliverContactAlerts();
    expect(sent.length === 3 && sent.every((p) => p.chat_id === MASTER_CHAT_ID && p.parse_mode === 'HTML'));
    expect(sent[0].text.includes('заблокировал бота') && sent[0].text.includes('Анна &lt;A&gt; &amp; Б'));
    expect(sent[0].text.includes('@anna') && sent[0].text.includes('01.01 · 00:15 МСК'));
    expect(sent[1].text.includes('Клиент вернулся') && sent[1].text.includes('Ник не указан · ID 101'));
    expect(sent[2].text.includes('Имя не указано'));
    expect(changes[0][0] === 'DELETE' && changes[1][0] === 'DELETE');
    expect(changes[2][0] === 'PATCH' && changes[2][1] === 'eq.3' && changes[2][2].claimed_at === null);
    expect(Date.parse(changes[2][2].ready_at) >= now + 120000);
  } finally {
    globalThis.fetch = prior;
  }
});

Deno.test('A block after the batch was claimed stops that send only', async () => {
  const prior = globalThis.fetch;
  const sent: string[] = [];
  const states: string[] = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/rpc/ns_mail_batch')) {
      return Response.json(['101', '102'].map((recipient) => ({
        recipient,
        broadcast: 'draft',
        attempts: 1,
        title: 'Test',
        body: 'Hello',
        link: 'none',
      })));
    }
    if (url.pathname.endsWith('/ns_removed_contacts')) {
      return Response.json(url.searchParams.get('id') === 'eq.101' ? [{ id: '101' }] : []);
    }
    if (url.pathname.endsWith('/ns_deliveries')) {
      states.push(JSON.parse(String(init?.body)).state);
      return new Response(null, { status: 204 });
    }
    expect(url.pathname.endsWith('/sendMessage'));
    sent.push(JSON.parse(String(init?.body)).chat_id);
    return Response.json({ ok: true });
  };
  try {
    await deliver();
    expect(sent.join() === '102' && states.join() === 'skipped,sent');
  } finally {
    globalThis.fetch = prior;
  }
});
