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
  const answers: any[] = [];
  let starts = 0;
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
        if (url.pathname.endsWith('answerCallbackQuery')) answers.push(await req.json());
        else sent.push(await req.json());
        return Response.json({ ok: true });
      }
      if (url.hostname === 'test.invalid' && req.method === 'POST' && url.pathname.endsWith('/rpc/ns_contact_change')) {
        const event = await req.json();
        check(event.p_chat === '42' && event.p_master === '777' && event.p_event === 'start'
          && event.p_time === 1798751000 && event.p_update === 55, 'Unexpected /start registration');
        ++starts;
        return Response.json({accepted:true,notify:false});
      }
      check(req.method === 'GET' && url.hostname === 'test.invalid', 'Unexpected database operation');
      return Response.json(url.pathname.endsWith('appointments') && url.searchParams.has('id') ? record : []);
    };
    await import('../functions/telegram_webhook/index.ts');
    async function run(id: number, command: string, screen: string, callback = false) {
      const message = { chat: { id, type: 'private' }, from: { id, is_bot: false }, date: 1798751000, message_id: 1, text: command };
      const data = callback
        ? { callback_query: { id: 'q', message, from: { id }, data: command } }
        : { message };
      sent.length = 0;
      const response = await handle(
        new Request('https://test.invalid/', {
          method: 'POST',
          headers: { 'x-telegram-bot-api-secret-token': 'offline' },
          body: JSON.stringify({ ...data, update_id: 55 }),
        }),
      );
      check(response.ok && sent.length === 1, command);
      const reply = sent[0];
      check(String(reply.chat_id) === String(id) && reply.parse_mode === 'HTML', command);
      check(
        reply.text.includes('<tg-emoji emoji-id="') &&
          reply.reply_markup.inline_keyboard
            .flat()
            .every((b: any) => /^\d{19}$/.test(b.icon_custom_emoji_id)),
        'Custom emoji ' + command,
      );
      const link = new URL(reply.reply_markup.inline_keyboard[0][0].web_app.url);
      check(link.search === '?screen=' + screen, command + ' returned ' + link.search);
      return reply;
    }
    await run(777, '/journal', 'journal');
    await run(777, '/journal_all', 'journal');
    const menu = (await run(777, '/start', 'master')).reply_markup.inline_keyboard;
    check(
      menu[0][0].style === 'success' &&
        menu[1][0].web_app.url.endsWith('screen=journal') &&
        menu[1][0].style === 'primary' &&
        menu[1][1].style === 'primary' &&
        !('style' in menu[2][0]),
      'Master menu',
    );
    const customer = (await run(42, '/start', 'book')).reply_markup.inline_keyboard;
    check(starts === 1, 'Expected exactly one private client start');
    check(
      customer[0][0].style === 'success' &&
        customer[1][0].style === 'primary' &&
        !('style' in customer[2][0]),
      'Client menu',
    );
    await run(777, '/payments', 'deposits');
    await run(777, '/slots', 'calendar');
    await run(777, 'back_journal', 'journal', true);
    await run(777, 'completed_list', 'journal&tab=done', true);
    await run(42, '/journal', 'my_bookings');
    await run(42, 'cbook_my', 'my_bookings', true);
    const card = await run(777, 'view_' + visit, 'journal&visit=' + visit, true);
    check(card.reply_markup.inline_keyboard[0][0].style === 'primary', 'Visit button');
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
    check(
      sent.every((m) => m.reply_markup.inline_keyboard[0][0].style === 'primary') &&
        sent[1].reply_markup.inline_keyboard[1][0].style === 'success',
      'Reminder colors',
    );
    check(
      sent.every(
        (m) =>
          JSON.stringify(m.rich_message).includes('"type":"custom_emoji"') &&
          m.reply_markup.inline_keyboard[0][0].icon_custom_emoji_id,
      ),
      'Rich headings and buttons',
    );
    const { deferReview } = await import('../functions/telegram_webhook/followups.ts');
    async function dismiss(active: boolean) {
      sent.length = 0;
      answers.length = 0;
      const message = {
        chat: { id: 42, type: 'private' },
        message_id: 123,
        reply_markup: {
          inline_keyboard: active ? [[{ text: 'Не сейчас', callback_data: deferReview }]] : [],
        },
      };
      const response = await handle(
        new Request('https://test.invalid/', {
          method: 'POST',
          headers: { 'x-telegram-bot-api-secret-token': 'offline' },
          body: JSON.stringify({
            callback_query: { id: 'later', from: { id: 42 }, message, data: deferReview },
          }),
        }),
      );
      check(
        response.ok && answers.length === 1 && answers[0].callback_query_id === 'later',
        'Acknowledgment',
      );
    }
    await dismiss(true);
    check(
      sent.length === 1 &&
        sent[0].chat_id === 42 &&
        sent[0].message_id === 123 &&
        sent[0].reply_markup.inline_keyboard.length === 0 &&
        answers[0].text.includes('Мои записи'),
      'Dismiss only this prompt',
    );
    await dismiss(false);
    check(!sent.length, 'Do not edit other messages');
  } finally {
    Deno.serve = serve;
    globalThis.fetch = originalFetch;
    for (const [key, value] of old)
      if (value == null) Deno.env.delete(key);
      else Deno.env.set(key, value);
  }
});
