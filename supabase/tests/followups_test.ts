// Offline, run with Deno test --allow-env. No network permissions required.
import { deliverFollowups, visitMessage } from '../functions/telegram_webhook/followups.ts';
import { MASTER_CHAT_ID } from '../functions/telegram_webhook/telegram.ts';

const row = {
  id: 'visit',
  slot_id: 'slot',
  chat_id: '42',
  client_name: 'A <B>',
  service: 'C & D',
  slot_time: '2026-12-29T13:30:00Z',
  client_due: true,
  master_due: true,
  claimed_at: '2026-12-29T16:00:00Z',
};
function expect(value: unknown) {
  if (!value) throw new Error('Unexpected follow-up');
}
Deno.test('Master opens the scheduled visit, client opens only the rating form', () => {
  const review = visitMessage(row, false),
    cash = visitMessage(row, true);
  expect(review.chat_id === '42' && cash.chat_id === MASTER_CHAT_ID);
  expect(
    review.text.includes('16:30') && review.text.includes('C &amp; D') && !review.text.includes('A &lt;B'),
  );
  const [write, later] = review.reply_markup.inline_keyboard[0];
  expect(write.style === 'success' && write.text === 'Написать отзыв');
  expect(later?.text === 'Не сейчас' && later.callback_data === 'review_later' && !('style' in later));
  expect(
    cash.reply_markup.inline_keyboard[0].length === 1 &&
      cash.reply_markup.inline_keyboard[0][0].style === 'success',
  );
  expect(review.text.includes('5413708115130483633') && write.icon_custom_emoji_id === '5348221138155644425');
  expect(!('icon_custom_emoji_id' in later));
  expect(cash.text.includes('A &lt;B&gt;'));
  const link = (m: typeof review) => new URL(m.reply_markup.inline_keyboard[0][0].web_app.url).searchParams;
  expect(link(review).get('screen') === 'feedback' && link(review).get('visit') === row.id);
  expect(
    link(cash).get('screen') === 'checkout' &&
      link(cash).get('visit') === row.id &&
      link(cash).get('slot') === row.slot_id,
  );
});
Deno.test('A rejected cash request retries independently of a successful review prompt', async () => {
  const original = globalThis.fetch;
  const sent: string[] = [];
  const patches: any[] = [];
  try {
    globalThis.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      if (url.pathname.endsWith('/rpc/ns_claim_followups')) return Response.json([row]);
      if (url.pathname.endsWith('/sendMessage')) {
        const { chat_id } = JSON.parse(String(init?.body));
        sent.push(chat_id);
        return chat_id === '42'
          ? Response.json({ ok: true })
          : Response.json({ ok: false, error_code: 429 }, { status: 429 });
      }
      if (url.pathname.endsWith('/appointments') && init?.method === 'PATCH') {
        patches.push(JSON.parse(String(init.body)));
        return new Response(null, { status: 204 });
      }
      throw Error('Unexpected request');
    };
    await deliverFollowups();
    expect(sent.length === 2 && sent.includes('42') && sent.includes(MASTER_CHAT_ID));
    expect(
      patches.length === 1 &&
        patches[0].ns_cash_requested_at === null &&
        !('review_requested_at' in patches[0]),
    );
  } finally {
    globalThis.fetch = original;
  }
});
