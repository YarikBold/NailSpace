// Offline unit tests. No network permissions and no production credentials are required.
import { attempt, message } from '../functions/telegram_webhook/broadcast.ts';

const job = {
  broadcast: 'preview',
  recipient: '123',
  attempts: 1,
  title: 'Май <3',
  body: 'Лак & дизайн\n<a>',
  link: 'book' as const,
};
function expect(ok: boolean) {
  if (!ok) throw new Error('Unexpected broadcast result');
}

Deno.test('Text is literal and the destination is a private chat', () => {
  const request = message(job, job.recipient);
  expect(request.text.includes('Май &lt;3') && request.text.includes('Лак &amp; дизайн\n&lt;a&gt;'));
  expect(request.reply_markup?.inline_keyboard[0][0].web_app.url.endsWith('screen=book') === true);
  expect(request.reply_markup?.inline_keyboard[0][0].style === 'success');
  expect(
    message({ ...job, link: 'mine' }, job.recipient).reply_markup?.inline_keyboard[0][0].style === 'primary',
  );
  expect(!message({ ...job, link: 'none' }, job.recipient).reply_markup);
  expect(
    message({ ...job, link: 'mine' }, job.recipient).reply_markup?.inline_keyboard[0][0].web_app.url.endsWith(
      'screen=my_bookings',
    ) === true,
  );
});
Deno.test('Silent delivery uses the frozen campaign option and normal delivery keeps its sound', async () => {
  expect(!message(job, job.recipient).disable_notification);
  const result = await attempt({ ...job, silent: true }, async (_, payload: any) => ({
    ok: payload.disable_notification === true && payload.chat_id === job.recipient,
  }));
  expect(result.state === 'sent');
});
Deno.test('Only explicit Telegram throttling is retried and respects retry_after', async () => {
  const retry = async () => ({ ok: false, error_code: 429, parameters: { retry_after: 120 } });
  const now = Date.now();
  const queued = await attempt(job, retry);
  expect(queued.state === 'waiting' && Date.parse(queued.ready_at!) >= now + 120000);
  expect((await attempt({ ...job, attempts: 4 }, retry)).state === 'failed');
  expect((await attempt(job, async () => ({ ok: false, error_code: 403 }))).state === 'failed');
  expect((await attempt(job, async () => null)).state === 'unknown');
  expect(
    (
      await attempt(job, async () => {
        throw new Error('Timeout');
      })
    ).state === 'unknown',
  );
  expect(
    (
      await attempt(job, async (method, payload: any) => ({
        ok: method === 'sendMessage' && payload.chat_id === '123',
      }))
    ).state === 'sent',
  );
});
