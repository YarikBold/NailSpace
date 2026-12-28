import { emoji } from './emoji.ts';
import { button, result } from './common.ts';
import { MASTER_CHAT_ID, supabase, tg } from './telegram.ts';

type Followup = {
  id: string;
  slot_id: string;
  chat_id: string | null;
  client_name: string;
  service: string;
  slot_time: string;
  client_due: boolean;
  master_due: boolean;
  claimed_at: string;
};
const escapeText = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
export const deferReview = 'review_later';
export const reviewButton = (id: string) =>
  button('Написать отзыв', 'feedback&visit=' + encodeURIComponent(id), 'success');

export function visitMessage(row: Followup, master: boolean) {
  const when = new Date(row.slot_time).toLocaleString('ru-RU', {
    timeZone: 'Europe/Moscow',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  });
  const detail = [master ? escapeText(row.client_name) : '', escapeText(row.service), when + ' МСК']
    .filter(Boolean)
    .join('\n');
  const title = master ? 'Время занести визит в кассу' : 'Как прошёл визит?';
  const prompt = master
    ? 'Открой карточку клиента и укажи, сколько получила за визит.'
    : 'Спасибо, что выбрала NailSpace! Оцени работу от 1 до 5 звёзд. Можно добавить пару слов и фото маникюра.';
  const action = master
    ? button(
        'Занести в кассу',
        'checkout&visit=' + encodeURIComponent(row.id) + '&slot=' + encodeURIComponent(row.slot_id),
        'success',
      )
    : reviewButton(row.id);
  return {
    chat_id: master ? MASTER_CHAT_ID : row.chat_id,
    parse_mode: 'HTML',
    text: emoji(master ? 'check' : 'thanks') + ' <b>' + title + '</b>\n\n<blockquote>' + detail + '</blockquote>\n\n' + prompt,
    reply_markup: {
      inline_keyboard: [
        [action, ...(master ? [] : [{ text: 'Не сейчас', callback_data: deferReview }])] as const,
      ],
    },
  };
}
async function send(row: Followup, master: boolean) {
  const reply = await tg('sendMessage', visitMessage(row, master));
  if (reply?.ok) return;
  // A timeout may mean Telegram accepted the message. Only retry explicit transient rejections.
  const code = reply?.error_code;
  if (code === 429 || code >= 500) {
    const field = master ? 'ns_cash_requested_at' : 'review_requested_at';
    await result(
      supabase
        .from('appointments')
        .update({ [field]: null })
        .eq('id', row.id)
        .eq('slot_id', row.slot_id)
        .eq(field, row.claimed_at),
    );
  }
  console.warn('Visit notification failed', master ? 'cash' : 'review', code ?? 'unknown');
}
export async function deliverFollowups() {
  if (!MASTER_CHAT_ID) throw new Error('Missing master');
  const rows: Followup[] = await result(supabase.rpc('ns_claim_followups', { p_master: MASTER_CHAT_ID }));
  for (const row of rows) {
    const outcomes = await Promise.allSettled([
      row.client_due && send(row, false),
      row.master_due && send(row, true),
    ]);
    if (outcomes.some((r) => r.status === 'rejected')) console.error('Visit notification error');
  }
}
