// Offline webhook exercise. Replace both transports before importing the edge entry point.
Deno.test('Journal and appointment messages open the appropriate Mini App screen', async () => {
  const visit = '12000000-0000-0000-0000-000000000001';
  const record = {
    id: visit,
    client_name: 'A <B>',
    service: 'Nails & Care',
    status: 'confirmed',
    slots: { slot_time: '2027-01-03T10:00:00+03:00' },
  };
  const sent: any[] = [];
  const env = {
    SUPABASE_URL: 'https://test.invalid',
    SUPABASE_SERVICE_ROLE_KEY: 'fake',
    TELEGRAM_BOT_TOKEN: 'test',
    TELEGRAM_CHAT_ID: '777',
    TELEGRAM_WEBHOOK_SECRET: 'offline',
  };
  const old = Object.keys(env).map((key) => [key, Deno.env.get(key)] as const);
  const { serve } = Deno,
    originalFetch = globalThis.fetch;
  let handle!: (req: Request) => Promise<Response>;
  function check(condition: unknown, what: string) {
    if (!condition) throw new Error(what);
  }
  try {
    for (const [k, v] of Object.entries(env)) Deno.env.set(k, v);
    Deno.serve = ((fn: typeof handle) => {
      handle = fn;
    }) as unknown as typeof serve;
    globalThis.fetch = async (input, init) => {
      const req = new Request(input, init),
        url = new URL(req.url);
      if (url.hostname === 'api.telegram.org') {
        if (!url.pathname.endsWith('answerCallbackQuery')) sent.push(await req.json());
        return Response.json({ ok: true });
      }
      check(req.method === 'GET' && url.hostname === 'test.invalid', 'Unexpected database operation');
      return Response.json(url.pathname.endsWith('appointments') && url.searchParams.has('id') ? record : []);
    };
    await import('../functions/telegram_webhook/index.ts');
    async function run(id: number, command: string, screen: string, callback = false) {
      const message = { chat: { id, type: 'private' }, message_id: 1, text: command };
      const data = callback
        ? { callback_query: { id: 'q', message, from: { id }, data: command } }
        : { message };
      sent.length = 0;
      const response = await handle(
        new Request('https://test.invalid/', {
          method: 'POST',
          headers: { 'x-telegram-bot-api-secret-token': 'offline' },
          body: JSON.stringify(data),
        }),
      );
      check(response.ok && sent.length === 1, command);
      const reply = sent[0];
      check(String(reply.chat_id) === String(id) && reply.parse_mode === 'HTML', command);
      const link = new URL(reply.reply_markup.inline_keyboard[0][0].web_app.url);
      check(link.search === '?screen=' + screen, command + ' returned ' + link.search);
      return reply;
    }
    await run(777, '/journal', 'journal');
    await run(777, '/journal_all', 'journal');
    await run(777, '/start', 'journal');
    await run(777, '/payments', 'deposits');
    await run(777, '/slots', 'calendar');
    await run(777, 'back_journal', 'journal', true);
    await run(777, 'completed_list', 'journal&tab=done', true);
    await run(42, '/journal', 'my_bookings');
    await run(42, 'cbook_my', 'my_bookings', true);
    const card = await run(777, 'view_' + visit, 'journal&visit=' + visit, true);
    check(card.text.includes('A &lt;B&gt;') && card.text.includes('Nails &amp; Care'), 'Unescaped card');
    const { sendPaymentMessage, sendVisitReminder } = await import(
      '../functions/telegram_webhook/booking.ts'
    );
    sent.length = 0;
    await sendPaymentMessage('42', {
      ...record,
      status: 'awaiting_payment',
      ns_payment: { bank: 'A', details: '100' },
      prepayment_amount: 200,
      payment_expires_at: record.slots.slot_time,
    });
    await sendVisitReminder({ ...record, chat_id: '42' }, 'tomorrow');
    check(
      sent.length === 2 &&
        sent.every((m) =>
          m.reply_markup.inline_keyboard[0][0].web_app.url.endsWith('screen=my_bookings&visit=' + visit),
        ),
      'Wrong client link',
    );
  } finally {
    Deno.serve = serve;
    globalThis.fetch = originalFetch;
    for (const [key, value] of old)
      if (value == null) Deno.env.delete(key);
      else Deno.env.set(key, value);
  }
});
