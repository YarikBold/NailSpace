import { emoji, icon, screenSymbol, type SymbolName } from './emoji.ts';
import { MASTER_CHAT_ID, supabase as db, tg } from './telegram.ts';
export const appUrl = 'https://yarikbold.github.io/NailSpace/miniapp/';
export const bucket = 'nailspace-private';
export class Notice extends Error {}
export function check(value: unknown, msg = 'Проверьте введённые данные.'): asserts value {
  if (!value) throw new Notice(msg);
}
export const isId = (s: unknown) =>
  typeof s === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(s);
export async function result(q: PromiseLike<any>) {
  const { data, error } = await q;
  if (error) throw error;
  return data;
}
export const setting = async (key: string) =>
  (await result(db.from('ns_settings').select('value').eq('key', key).maybeSingle()))?.value;
export const put = (key: string, value: any) => result(db.from('ns_settings').upsert({ key, value }));
export const local = (v: string | number) => new Date(new Date(v).getTime() + 10800000).toISOString();
export type ButtonStyle = 'success' | 'primary' | 'danger';
// Telegram uses the local chat theme when style is absent.
export const button = (
  text: string,
  screen: string,
  style: ButtonStyle | null = 'primary',
  symbol: SymbolName = screenSymbol(screen),
) => ({
  text,
  ...icon(symbol),
  web_app: { url: appUrl + '?screen=' + screen },
  ...(style ? { style } : {}),
});
export function notice(
  title: string,
  lines: string[],
  actions: ReturnType<typeof button>[][],
  symbol: SymbolName = 'sparkles',
) {
  const clean = (s: string) =>
    String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return {
    parse_mode: 'HTML',
    text:
      emoji(symbol) +
      ' <b>' +
      clean(title) +
      '</b>\n\n<blockquote>' +
      lines.map(clean).join('\n') +
      '</blockquote>',
    reply_markup: { inline_keyboard: actions },
  };
}
export async function prefs(id: string) {
  return (
    (await result(db.from('ns_clients').select('preferences').eq('id', id).maybeSingle()))?.preferences || {}
  );
}
export async function push(
  id: string,
  k: number,
  title: string,
  msg: string,
  screen: string,
  symbol: SymbolName = 'check',
) {
  if (!id || !/^\d+$/.test(id)) return;
  const p = await prefs(id).catch(() => null);
  if (!p) return;
  if (p.on?.[k] === false) return;
  const labels: Record<string, string> = {
    journal: 'Открыть журнал',
    my_bookings: 'Мои записи',
    rewards: 'Моя карта',
    loyalty: 'Проверить бонус',
    deposits: 'К предоплатам',
    calendar: 'Открыть график',
    cash: 'Открыть кассу',
    reviews: 'К отзывам',
  };
  const label = screen.includes('&visit=')
    ? 'Открыть запись'
    : labels[screen] || (id === MASTER_CHAT_ID ? 'Открыть кабинет' : 'Открыть NailSpace');
  await tg('sendMessage', { chat_id: id, ...notice(title, [msg], [[button(label, screen)]], symbol) });
}
export async function allPages(query: () => any) {
  const rows: any[] = [];
  for (let offset = 0; ; offset += 500) {
    const page = await result(query().range(offset, offset + 499));
    rows.push(...page);
    if (page.length < 500) return rows;
  }
}
export async function windowData() {
  const now = Date.now(),
    from = new Date(now - 86400000).toISOString(),
    to = new Date(now + 371 * 86400000).toISOString();
  const [slots, pauses, active, services] = await Promise.all([
    allPages(() =>
      db
        .from('slots')
        .select('*')
        .gte('slot_time', local(now).slice(0, 10) + 'T00:00:00+03:00')
        .lte('slot_time', to)
        .order('slot_time'),
    ),
    allPages(() => db.from('ns_breaks').select('*').gt('starts', from).lt('starts', to).order('starts')),
    allPages(() =>
      db
        .from('appointments')
        .select('slot_id,ns_minutes,slots!inner(slot_time)')
        .neq('status', 'canceled')
        .gte('slots.slot_time', from)
        .lte('slots.slot_time', to)
        .order('id'),
    ),
    result(db.from('services').select('*').order('sort_order').order('created_at')),
  ]);
  const blocks = pauses
    .map((b: any) => [Date.parse(b.starts), b.duration])
    .concat(active.map((a: any) => [Date.parse(a.slots.slot_time), a.ns_minutes || 150]));
  const min = Math.min(
    ...services.filter((v: any) => v.is_active).map((v: any) => Math.round(v.duration_hours * 60)),
  );
  for (const slot of slots) {
    const time = Date.parse(slot.slot_time);
    let until = Date.parse(local(time).slice(0, 10) + 'T00:00:00+03:00') + 86400000;
    for (const [start, len] of blocks) if (start + len * 60000 > time) until = Math.min(until, start);
    slot.room =
      slot.status === 'available' && time > now ? Math.max(0, Math.floor((until - time) / 60000)) : 0;
    slot.free = slot.room >= min;
  }
  return { slots, pauses, services };
}
