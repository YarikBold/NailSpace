import { emoji } from './emoji.ts';
import { MASTER_CHAT_ID, supabase as db, tg } from './telegram.ts';
import { button, check, isId, result } from './common.ts';

type Content = { title: string; body: string; link: 'book' | 'mine' | 'none'; silent?: boolean };
type Job = Content & { broadcast: string; recipient: string; attempts: number };
type Telegram = (method: string, payload: unknown) => Promise<any>;
const html = (str: string) => str.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export function message(content: Content, chat: string) {
  const cta =
    content.link === 'book'
      ? button('Выбрать время', 'book', 'success')
      : button('Мои записи', 'my_bookings');
  return {
    chat_id: chat,
    ...(content.silent === true ? { disable_notification: true } : {}),
    parse_mode: 'HTML',
    text:
      '<b>' +
      html(content.title) +
      '</b>\n\n' +
      html(content.body) +
      '\n\n' +
      emoji('bow') +
      ' <i>NailSpace</i>',
    link_preview_options: { is_disabled: true },
    ...(content.link === 'none' ? {} : { reply_markup: { inline_keyboard: [[cta]] } }),
  };
}

export async function attempt(job: Job, send: Telegram) {
  // If the connection breaks after sending, receipt is unknown. Retry only explicit refusals for throttling.
  const reply = await send('sendMessage', message(job, job.recipient)).catch(() => null);
  if (reply?.ok === true) return { state: 'sent' };
  if (reply?.error_code === 429 && job.attempts < 4) {
    const delay = Math.max(5, Number(reply.parameters?.retry_after) || 60);
    return { state: 'waiting', ready_at: new Date(Date.now() + delay * 1000).toISOString() };
  }
  return { state: reply?.ok === false ? 'failed' : 'unknown' };
}

export async function deliver() {
  check(/^[1-9]\d+$/.test(MASTER_CHAT_ID));
  const jobs: Job[] = await result(db.rpc('ns_mail_batch', { master_id: MASTER_CHAT_ID }));
  // Keep the worker independent of the lifetime of the Mini App.
  for (const job of jobs) {
    // A block can arrive after this batch was claimed, including during another send.
    const removed = await result(
      db.from('ns_removed_contacts').select('id').eq('id', job.recipient).maybeSingle(),
    );
    const outcome = removed ? { state: 'skipped' } : await attempt(job, tg);
    await result(
      db
        .from('ns_deliveries')
        .update(outcome)
        .eq('broadcast', job.broadcast)
        .eq('recipient', job.recipient)
        .eq('state', 'sending')
        .eq('attempts', job.attempts),
    );
    await new Promise((resolve) => setTimeout(resolve, 70));
  }
}

export async function broadcast(p: any) {
  const master_id = MASTER_CHAT_ID;
  check(/^[1-9]\d+$/.test(master_id));
  switch (p.op) {
    case 'mailStatus':
      return await result(db.rpc('ns_mail_status', { master_id }));
    case 'mailTest':
    case 'mailPreview': {
      const title = typeof p.title === 'string' ? p.title.trim() : '';
      const body = typeof p.body === 'string' ? p.body.trim() : '';
      check(
        title && title.length <= 70 && body && body.length <= 1500,
        'Заполните заголовок и текст сообщения.',
      );
      check(
        ['book', 'mine', 'none'].includes(p.link) && ['all', 'upcoming', 'tomorrow'].includes(p.audience),
      );
      if (p.op === 'mailTest') {
        const reply = await tg('sendMessage', message({ title, body, link: p.link, silent: p.silent === true }, master_id));
        check(reply?.ok, 'Не удалось доставить пробное сообщение. Откройте чат и нажмите /start.');
        return { ok: true };
      }
      return await result(
        db.rpc('ns_mail_preview', {
          master_id,
          segment: p.audience,
          heading: title,
          msg: body,
          target: p.link,
          silent_mode: p.silent === true,
        }),
      );
    }
    case 'mailConfirm': {
      check(
        isId(p.id) && (await result(db.rpc('ns_mail_confirm', { draft: p.id }))),
        'Проверьте историю. Такая рассылка уже запущена или срок предпросмотра истёк.',
      );
      const runtime = (globalThis as any).EdgeRuntime;
      if (runtime?.waitUntil)
        runtime.waitUntil(deliver().catch(() => console.error('Delivery worker failed')));
      return { ok: true };
    }
    case 'mailStop':
      check(isId(p.id));
      await result(db.rpc('ns_mail_stop', { draft: p.id }));
      return { ok: true };
  }
}
