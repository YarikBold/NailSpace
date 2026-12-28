import { button, notice } from '../functions/telegram_webhook/common.ts';
import { emoji, richHeading, standardEmoji } from '../functions/telegram_webhook/emoji.ts';
import { tg } from '../functions/telegram_webhook/telegram.ts';

function expect(ok: unknown) {
  if (!ok) throw Error('Unexpected emoji handling');
}

Deno.test('Each menu links to its original screen and keeps exact Telegram IDs', () => {
  const keys = [
    'master',
    'journal',
    'calendar',
    'deposits',
    'cash',
    'people',
    'channel',
    'broadcast',
    'alerts',
  ];
  const actions = keys.map((screen) => button(screen, screen));
  expect(
    actions.every(
      (b, i) =>
        /^\d{19}$/.test(b.icon_custom_emoji_id) &&
        new URL(b.web_app.url).searchParams.get('screen') === keys[i],
    ),
  );
  expect(new Set(actions.map((x) => x.icon_custom_emoji_id)).size === keys.length);
  const title = '<tg-emoji emoji-id="123">X</tg-emoji>';
  const msg = notice(title, ['A & B'], [actions], 'diamond');
  expect(msg.text.includes('&lt;tg-emoji') && msg.text.includes('A &amp; B'));
  expect(emoji('bow').includes('5350385007103878240'));
  const plain = JSON.parse(standardEmoji({ ...msg, rich: richHeading('clock', 'Reminder') })!);
  expect(plain.text.startsWith('💎 <b>&lt;tg-emoji') && plain.rich[0] === '⏰');
  expect(plain.reply_markup.inline_keyboard[0][0].web_app.url === actions[0].web_app.url);
  expect(standardEmoji(plain) === null);
});

Deno.test('One unadorned retry only for a rejected emoji, no duplicates on transport failure', async () => {
  const original = globalThis.fetch;
  try {
    const payload = {
      chat_id: '42',
      ...notice('Запись', ['Проверка'], [[button('Открыть', 'journal&visit=1', 'success')]], 'thanks'),
    };
    const sent: any[] = [];
    for (const code of [400, 429, 500, 0]) {
      sent.length = 0;
      globalThis.fetch = async (_, init) => {
        sent.push(JSON.parse(String(init?.body)));
        if (code === 0) throw new Error('test timeout');
        if (sent.length === 2) return Response.json({ ok: true });
        return Response.json(
          { ok: false, error_code: code, description: 'CUSTOM_EMOJI_INVALID' },
          { status: code },
        );
      };
      const reply = await tg('sendMessage', payload);
      expect(sent.length === (code === 400 ? 2 : 1));
      if (code === 400) {
        const cta = sent[1].reply_markup.inline_keyboard[0][0];
        expect(reply.ok && sent[1].text.startsWith('🫶 ') && !cta.icon_custom_emoji_id);
        expect(cta.style === 'success' && cta.web_app.url.endsWith('screen=journal&visit=1'));
      }
    }
  } finally {
    globalThis.fetch = original;
  }
});
