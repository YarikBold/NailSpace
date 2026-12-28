// Telegram's 64-bit custom emoji IDs must stay strings. Only used in direct bot chats.
const symbols = {
  // gently_by_TgEmojiBot, catbasil_by_TgEmojiBot, pixelpack1_by_TgEmojiBot
  bow: ['5350385007103878240', '🎀'],
  thanks: ['5413708115130483633', '🫶'],
  heart: ['5422565024889595815', '💜'],
  // pulsar_pulse_by_PulsarMarketBot
  channel: ['5348262829403188108', '📢'],
  clock: ['5348238653032276953', '⏰'],
  check: ['5348445670455943636', '✅'],
  master: ['5345941322270289475', '💼'],
  diamond: ['5346173765900345546', '💎'],
  app: ['5348302330217407740', '📱'],
  chat: ['5348438721198860908', '💬'],
  card: ['5348533712990547627', '💳'],
  wallet: ['5346214507960120304', '👛'],
  settings: ['5346034969737208590', '⚙️'],
  warning: ['5348518573230833874', '⚠️'],
  edit: ['5346098011267184149', '✏️'],
  journal: ['5346207434148980520', '📋'],
  move: ['5348235921433080508', '🔄'],
  poster: ['5348573222394703417', '📝'],
  star: ['5348221138155644425', '⭐'],
  gift: ['5345916304085790027', '🎁'],
  sparkles: ['5346144452748553633', '✨'],
  people: ['5345899231590789685', '👥'],
  send: ['5346148142125461987', '📤'],
} as const;
export type SymbolName = keyof typeof symbols;
const screens: Record<string, SymbolName> = {
  book: 'sparkles',
  my_bookings: 'journal',
  rewards: 'gift',
  alerts: 'settings',
  master: 'master',
  journal: 'journal',
  calendar: 'clock',
  deposits: 'card',
  cash: 'wallet',
  people: 'people',
  channel: 'channel',
  broadcast: 'send',
  loyalty: 'gift',
  reviews: 'star',
  checkout: 'wallet',
  feedback: 'star',
  poster: 'poster',
};
export function screenSymbol(screen: string): SymbolName {
  return screens[screen.split('&')[0]] ?? 'app';
}
export const icon = (name: SymbolName) => ({ icon_custom_emoji_id: symbols[name][0] });
export function emoji(name: SymbolName) {
  const [id, alt] = symbols[name];
  return `<tg-emoji emoji-id="${id}">${alt}</tg-emoji>`;
}
export function richHeading(name: SymbolName, title: string) {
  const [id, alt] = symbols[name];
  return [
    { type: 'custom_emoji', custom_emoji_id: id, alternative_text: alt },
    ' ',
    { type: 'bold', text: title },
  ];
}

// Rebuild only the decorations on a rejected request. Keep actions and user text intact.
export function standardEmoji(payload: unknown) {
  let changed = false;
  const next = JSON.stringify(payload, (key, value) => {
    if (key === 'icon_custom_emoji_id') {
      changed = true;
      return undefined;
    }
    if (value?.type === 'custom_emoji' && value.alternative_text) {
      changed = true;
      return value.alternative_text;
    }
    if (key === 'text' && typeof value === 'string' && value.includes('<tg-emoji ')) {
      changed = true;
      return value.replace(/<tg-emoji emoji-id="\d+">([^<]+)<\/tg-emoji>/g, '$1');
    }
    return value;
  });
  return changed ? next : null;
}
