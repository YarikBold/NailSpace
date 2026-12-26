import { MASTER_CHAT_ID, TG, tg, supabase as db } from './telegram.ts';
import { check, result, local, put, setting, windowData, push, bucket } from './common.ts';
import jpeg from 'npm:jpeg-js@0.4.4';

export async function connect(handle: string) {
  handle = handle
    .trim()
    .replace(/^https:\/\/t\.me\//, '@')
    .replace(/\/$/, '');
  check(/^(@[a-zA-Z0-9_]{5,32}|-100\d+)$/.test(handle), 'Пришлите ссылку или @имя канала.');
  const [info, bot] = await Promise.all([tg('getChat', { chat_id: handle }), tg('getMe', {})]);
  check(
    info?.result?.type === 'channel' && bot?.ok,
    'Канал недоступен. Добавьте бота администратором и повторите проверку.',
  );
  const rights = (await tg('getChatMember', { chat_id: info.result.id, user_id: bot.result.id }))?.result;
  check(
    rights?.status === 'administrator' && rights.can_post_messages && rights.can_edit_messages,
    '@' +
      bot.result.username +
      ' · ' +
      (rights?.status || 'нет данных') +
      ' · публикация ' +
      (rights?.can_post_messages ? 'да' : 'нет') +
      ' · редактирование ' +
      (rights?.can_edit_messages ? 'да' : 'нет'),
  );
  const prev = await setting('channel');
  const ch = { handle, title: info.result.title, id: info.result.id };
  if (prev?.id !== ch.id) await put('publication', nullValue);
  await put('channel', ch);
  return ch;
}
const nullValue = {};
export async function channelJob() {
  const ch = await setting('channel');
  if (ch?.pending) {
    try {
      await connect(ch.handle);
    } catch (e) {
      await put('channel', { ...ch, error: String(e), checked: new Date().toISOString() });
    }
    return;
  }
  const post = await setting('publication');
  if (ch?.id && post?.auto && post.channel === ch.id) await publish(null);
}

// A clean master-designed background and a digit strip are uploaded once.
// Redraw only the live schedule, including newly opened windows.
type Style = {
  layout: number;
  align: number;
  labels: number[];
  widths: number[];
  gold: string;
  height: number;
};
export function render(
  data: Uint8Array,
  groups: Map<string, string[]>,
  box: number[],
  style: Style,
  start: number,
) {
  const frame = jpeg.decode(data, { useTArray: true, maxResolutionInMP: 4, maxMemoryUsageInMB: 72 });
  const [x, y, width, height, strip, ...ink] = box;
  const chars = '0123456789:. +-%,₽';
  const cell = Math.floor(frame.width / chars.length),
    top = style.height;
  check(
    frame.width === 900 &&
      strip === 64 &&
      width >= 40 &&
      width <= frame.width &&
      height <= top &&
      height >= 32 &&
      x + width <= 903 &&
      y + height <= top + 3 &&
      frame.height >= top + 64,
  );
  const gold = style.gold
    .slice(1)
    .match(/../g)!
    .map((c) => parseInt(c, 16));
  function blend(px: number, py: number, color: number[], alpha: number) {
    const pos = (Math.round(py) * 900 + Math.round(px)) * 4;
    if (px < 0 || px >= 900 || py < 0 || py >= top) return;
    for (let k = 0; k < 3; k++)
      frame.data[pos + k] = Math.round(frame.data[pos + k] * (1 - alpha) + color[k] * alpha);
  }
  function pill(left: number, up: number, w: number, h: number, border: boolean) {
    const r = Math.min(h / 2, style.layout === 2 ? 18 : 40);
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const dx = Math.max(0, r - i, r - w + i),
          dy = Math.max(0, r - j, r - h + j);
        const d = Math.hypot(dx, dy);
        if (d <= r) blend(left + i, up + j, gold, border && d > r - 2 ? 0.96 : border ? 0.07 : 0.15);
      }
  }
  function glyph(
    srcX: number,
    srcY: number,
    w: number,
    h: number,
    dx: number,
    dy: number,
    k: number,
    color: number[],
  ) {
    for (let j = 0; j < h * k; j++)
      for (let i = 0; i < w * k; i++) {
        const pos = ((srcY + Math.floor(j / k)) * 900 + srcX + Math.floor(i / k)) * 4;
        const alpha = frame.data[pos] / 255;
        if (alpha > 0.04) blend(dx + i, dy + j, color, alpha);
      }
  }
  const lines = [...groups].flatMap(([date, times]) => {
    const index = Math.round((Date.parse(date) - start) / 86400000);
    const lines: { index: number; times: string[] }[] = [];
    for (let j = 0; j < times.length; j += 2)
      lines.push({ index: j === 0 ? index : -1, times: times.slice(j, j + 2) });
    return lines;
  });
  let pos = y;
  const full = lines.slice(0, Math.max(1, Math.floor(height / 103)));
  const scale = Math.min(1.05, height / full.reduce((n, r) => n + (r.index >= 0 ? 148 : 74), 0));
  for (const row of full) {
    const { index, times } = row,
      center = style.align;
    if (style.layout === 2) pill(x, pos, width, Math.round((index >= 0 ? 136 : 71) * scale), false);
    if (index >= 0) {
      const len = style.labels[index],
        labelScale = 0.87 * scale,
        w = Math.ceil(len * labelScale) + 44 * scale;
      const left = x + (center ? (width - w) / 2 : 0);
      if (style.layout === 5) pill(left, pos, w, 62 * scale, true);
      if (style.layout === 1) for (let i = 0; i < width; i++) blend(x + i, pos, gold, 0.5);
      glyph(
        450 * (index % 2),
        top + 64 + Math.floor(index / 2) * 56,
        len,
        56,
        left + 21 * scale,
        pos + 6 * scale,
        labelScale,
        gold,
      );
      pos += 71 * scale;
    }
    const size = (j: number) => Math.max(9, style.widths[j] || 16);
    const cols = times.map((t) =>
      [...t.replaceAll('−', '-')].map((c, i) => ({ code: chars.indexOf(c), accent: i >= 5 })),
    );
    const widths = cols.map(
      (col) => col.reduce((n, c) => n + (size(c.code) + 1) * (c.accent ? 0.77 : 1), 0) + 39,
    );
    const total = widths.reduce((a, b) => a + b, 0) + 32 * (times.length - 1);
    const k = Math.min(scale, width / total);
    let left = x + (center ? (width - k * total) / 2 : 0);
    for (const [idx, col] of cols.entries()) {
      if ([3, 4].includes(style.layout)) pill(left, pos, widths[idx] * k, 65 * k, style.layout === 4);
      left += 18 * k;
      for (const c of col) {
        const factor = (c.accent ? 0.77 : 1) * k,
          w = size(c.code);
        if (c.code >= 0)
          glyph(
            c.code * cell,
            top,
            cell,
            64,
            left - ((cell - w) * factor) / 2,
            pos + (c.accent ? 10 * k : 0),
            factor,
            c.accent ? gold : ink,
          );
        left += (w + 1) * factor;
      }
      left += 53 * k;
    }
    pos += 75 * scale;
  }
  return jpeg.encode(
    { width: frame.width, height: top, data: frame.data.subarray(0, top * frame.width * 4) as any },
    92,
  ).data;
}
async function scheduleFor(post: any) {
  check(/^\d{4}-\d{2}-\d{2}$/.test(post.start) && [1, 3, 7, 30].includes(post.period));
  const start = Date.parse(post.start),
    end = start + post.period * 86400000;
  const { slots } = await windowData();
  const grouped = new Map<string, string[]>();
  for (const s of slots) {
    const day = local(s.slot_time).slice(0, 10);
    if (!s.free || Date.parse(day) < start || Date.parse(day) >= end || (post.hotOnly && !s.hot)) continue;
    if (!grouped.has(day)) grouped.set(day, []);
    grouped
      .get(day)!
      .push(
        local(s.slot_time).slice(11, 16) +
          (s.hot ? ' ' + (s.hot.up ? '+' : '-') + s.hot.v + (s.hot.unit ? ' ₽' : '%') : ''),
      );
  }
  return { start, grouped };
}

function scheduleSnapshot(grouped: Map<string, string[]>) {
  const current = [...grouped]
    .flatMap(([date, list]) => list.map((t) => date + ' ' + t.replace('-', '−')))
    .join('|');
  return current;
}

// Only the master's explicit fallback action sends a message from the bot.
// Preparing a share never sends anything to a recipient or to a linked channel.
export async function shareCard(post: any) {
  const { grouped } = await scheduleFor(post);
  check(
    grouped.size > 0 && scheduleSnapshot(grouped) === post.snapshot,
    'Окна изменились. Обновите график перед отправкой.',
  );
  const prefix = 'data:image/jpeg;base64,';
  check(
    typeof post.cover === 'string' && post.cover.startsWith(prefix) && post.cover.length < 6700000,
    'Не удалось подготовить фото.',
  );
  const bytes = Uint8Array.from(atob(post.cover.slice(prefix.length)), (c) => c.charCodeAt(0));
  check(
    bytes.length < 5000000 &&
      bytes[0] === 255 &&
      bytes[1] === 216 &&
      bytes[2] === 255 &&
      bytes.at(-2) === 255 &&
      bytes.at(-1) === 217,
    'Не удалось подготовить фото.',
  );
  const url = 'https://t.me/nailspace_formbot?start=book';
  const caption =
    [post.title || 'Свободные окошки', post.contact, 'Время московское'].filter(Boolean).join('\n') +
    '\n\n' +
    url;
  const reply_markup = { inline_keyboard: [[{ text: 'Записаться', style: 'success', url }]] };
  if (post.toSelf) {
    const body = new FormData();
    body.set('chat_id', MASTER_CHAT_ID);
    body.set('photo', new Blob([bytes], { type: 'image/jpeg' }), 'nailspace.jpg');
    body.set('caption', caption);
    body.set('reply_markup', JSON.stringify(reply_markup));
    const reply = await fetch(TG + '/sendPhoto', { method: 'POST', body })
      .then((r) => r.json())
      .catch(() => null);
    check(reply?.ok, 'Не удалось подтвердить отправку. Проверьте личный чат с ботом.');
    return { sent: true };
  }
  const storage = db.storage.from(bucket);
  const old = await storage.list('shares', { limit: 50, sortBy: { column: 'created_at', order: 'asc' } });
  const expired = old.data
    ?.filter(
      (f) => /^[a-f0-9-]+\.jpg$/.test(f.name) && Date.parse(f.created_at || '') < Date.now() - 86400000,
    )
    .map((f) => 'shares/' + f.name);
  if (expired?.length) await storage.remove(expired);
  const path = 'shares/' + crypto.randomUUID() + '.jpg';
  await result(storage.upload(path, bytes, { contentType: 'image/jpeg' }));
  const { signedUrl } = await result(storage.createSignedUrl(path, 3600));
  const reply = await tg('savePreparedInlineMessage', {
    user_id: Number(MASTER_CHAT_ID),
    allow_user_chats: true,
    allow_bot_chats: true,
    allow_group_chats: true,
    allow_channel_chats: true,
    result: {
      type: 'photo',
      id: crypto.randomUUID(),
      photo_url: signedUrl,
      thumbnail_url: signedUrl,
      caption,
      reply_markup,
    },
  });
  check(
    reply?.ok && reply?.result?.id,
    'Не удалось открыть выбор чата. Получите карточку в чате бота и перешлите её.',
  );
  return { id: reply.result.id };
}

export async function publish(input: any) {
  const ch = await setting('channel');
  check(ch?.id, 'Сначала подключите канал.');
  const prev = await setting('publication');
  const post = input
    ? { ...input, channel: ch.id, message: prev?.channel === ch.id ? prev.message : null }
    : prev;
  if (!post || post.channel !== ch.id) return;
  const { start, grouped } = await scheduleFor(post);
  const caption: string[] = [];
  for (const [d, times] of grouped) {
    const date = d.slice(8) + '.' + d.slice(5, 7);
    caption.push(date + '   ' + times.join('   '));
  }
  const text =
    (caption.length ? post.title + '\n\n' + caption.join('\n') : 'Все окошки заняты').slice(0, 900) +
    '\n\n' +
    (post.contact || '') +
    ' · МСК';
  if (!input && prev.text === text) return;
  check(
    /^channel\/[\w-]+\.jpg$/.test(post.path) &&
      post.box?.length === 8 &&
      post.box.every((v: any) => Number.isInteger(v) && v >= 0 && v < 4096),
  );
  const { style, cover, snapshot } = post;
  check(
    style &&
      /^#[a-f0-9]{6}$/i.test(style.gold) &&
      style.labels?.length === post.period &&
      style.widths?.length === 18 &&
      [...style.labels, ...style.widths, style.height].every(
        (v: number) => Number.isInteger(v) && v > 0 && v <= 2400,
      ),
  );
  let bytes;
  if (input) {
    const current = scheduleSnapshot(grouped);
    check(snapshot === current && current, 'Окна изменились. Обновите график перед публикацией.');
    check(typeof cover === 'string' && cover.startsWith('data:image/jpeg;base64,') && cover.length < 9000000);
    bytes = Uint8Array.from(atob(cover.split(',')[1]), (c) => c.charCodeAt(0));
    delete post.cover;
    delete post.snapshot;
  } else {
    const file = await result(db.storage.from(bucket).download(post.path));
    bytes = render(new Uint8Array(await file.arrayBuffer()), grouped, post.box, style, start);
  }
  const fd = new FormData();
  fd.set('chat_id', String(ch.id));
  fd.set(
    'reply_markup',
    JSON.stringify({
      inline_keyboard: [[{ text: 'Записаться', style: 'success', url: 'https://t.me/nailspace_formbot?start=book' }]],
    }),
  );
  if (post.message) {
    fd.set('message_id', String(post.message));
    fd.set('media', JSON.stringify({ type: 'photo', media: 'attach://photo', caption: text }));
  } else fd.set('caption', text);
  fd.set('photo', new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' }), 'nailspace.jpg');
  const res = await fetch(TG + '/' + (post.message ? 'editMessageMedia' : 'sendPhoto'), {
    method: 'POST',
    body: fd,
  }).then((r) => r.json());
  if (!res.ok && !res.description?.includes('not modified')) {
    if (!input && [400, 403].includes(res.error_code)) {
      await put('publication', { ...prev, auto: false, problem: true });
      await push(MASTER_CHAT_ID, 5, 'Не удалось обновить пост', 'Проверьте канал и права бота.', 'channel');
    }
    check(false, 'Публикация недоступна. Проверьте права бота и наличие поста.');
  }
  if (!input && (await setting('publication'))?.path !== post.path) return;
  await put('publication', {
    ...post,
    text,
    problem: false,
    message: res.result?.message_id || post.message,
    updated: new Date().toISOString(),
  });
  if (!input)
    await push(
      MASTER_CHAT_ID,
      5,
      'Окошки обновлены',
      'В канале ' + ch.title + ' изменилось расписание.',
      'channel',
    );
}
