import { broadcast } from './broadcast.ts';
import { MASTER_CHAT_ID, SUPABASE_URL, json, supabase as db, tg, validateInitData } from './telegram.ts';
import {
  sendPaymentMessage,
  approvePayment,
  cancelBooking,
  expireHolds,
  formatMoscow,
  paymentSettings,
  submitPayment,
  reviewEligibility,
  publishReview,
} from './booking.ts';
import {
  allPages,
  bucket,
  check,
  isId,
  local,
  Notice,
  prefs,
  push,
  put,
  result,
  setting,
  windowData,
  button,
  notice,
} from './common.ts';
import { connect, publish, shareCard } from './channel.ts';
const number = (n: any, max: number, min = 0) => Number.isInteger(n) && n >= min && n <= max;
const text = (v: unknown, n = 120) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const person = (a: any) => a.chat_id || 'site:' + String(a.phone).replace(/\D/g, '') || a.id;
const myName = (u: any) => text([u.first_name, u.last_name].filter(Boolean).join(' ')) || 'Клиент';
const bank = (p: any) => (/сбер|sber/i.test(p?.bank) ? 0 : /альфа|alfa/i.test(p?.bank) ? 1 : 2);
const recipients = ['Сбер', 'Альфа-Банк', 'Т-Банк'];
const publicImage = (url: string) =>
  url?.startsWith(SUPABASE_URL + '/storage/v1/object/public/photos/') || /^work\d+\.jpg$/.test(url);
async function listVisits(master: boolean, id: string) {
  const rows: any[] = [];
  for (let offset = 0; ; offset += 500) {
    let q = db
      .from('appointments')
      .select('*,slots!inner(slot_time),appointment_photos(kind,file_id),ns_files(kind,path)')
      .order('created_at', { ascending: false })
      .order('id');
    if (!master) q = q.eq('chat_id', id);
    const page = await result(q.range(offset, offset + 499));
    rows.push(...page);
    if (page.length < 500) return rows;
  }
}
async function checkActive(id: string) {
  check(
    !(await result(db.from('ns_removed_contacts').select('id').eq('id', id).maybeSingle())),
    'Контакт удалён из базы клиентов.',
  );
}
export async function load(user: any, master: boolean, readOnly = false, splitHistory = true) {
  const uid = String(user.id);
  if (!readOnly) {
    await expireHolds();
    await result(db.from('ns_clients').upsert({ id: uid }, { onConflict: 'id', ignoreDuplicates: true }));
  }
  const [windows, visits, settings, customers, offers, profile, gallery, reviews, expenses, removedRows] =
    await Promise.all([
      windowData(),
      listVisits(master, uid),
      result(db.from('ns_settings').select('*')),
      allPages(() =>
        (master ? db.from('ns_clients').select('*') : db.from('ns_clients').select('*').eq('id', uid)).order(
          'id',
        ),
      ),
      allPages(() =>
        (master ? db.from('ns_rewards').select('*') : db.from('ns_rewards').select('*').eq('owner', uid))
          .order('created_at', { ascending: false })
          .order('id'),
      ),
      result(db.from('master_profile').select('description').eq('id', 1).maybeSingle()),
      result(db.from('portfolio_photos').select('*').order('sort_order').order('created_at')),
      allPages(() =>
        db
          .from('appointments')
          .select('id,review_rating,review_text,review_approved,review_published_at,appointment_photos(kind)')
          .not('review_published_at', 'is', null)
          .order('review_published_at', { ascending: false })
          .order('id'),
      ),
      master
        ? allPages(() =>
            db.from('ns_expenses').select('*').order('created_at', { ascending: false }).order('id'),
          )
        : [],
      master ? allPages(() => db.from('ns_removed_contacts').select('id').order('id')) : [],
    ]);
  const removed = new Set(removedRows.map((r: any) => r.id));
  const config = Object.fromEntries(settings.map((r: any) => [r.key, r.value]));
  const payment = config.payment || paymentSettings();
  const me = customers.find((c: any) => c.id === uid) || {};
  const clients = new Map<string, any>();
  if (!master)
    clients.set(uid, {
      id: uid,
      name: myName(user),
      contact: user.username ? '@' + user.username : '',
      phone: me.phone ? '+7' + me.phone : 'Telegram',
    });
  const files = new Set<string>();
  for (const a of visits) {
    const key = person(a);
    if (!clients.has(key))
      clients.set(key, { id: key, name: a.client_name, phone: a.phone, contact: a.contact, sourceId: a.id });
    if (a.status === 'archived') continue;
    a.person = key;
    a.ns_minutes ??= Math.round(
      (windows.services.find((svc: any) => svc.is_active && svc.name === a.service)?.duration_hours || 2.5) *
        60,
    );
    if (!master) {
      delete a.appointment_photos;
      a.ns_files = a.ns_files.filter((f: any) => f.kind === 'wish');
      if (a.status !== 'awaiting_payment') a.ns_payment = { index: bank(a.ns_payment || payment) };
    }
    for (const f of a.ns_files) if (!publicImage(f.path)) files.add(f.path);
    if (a.status === 'awaiting_payment' && !a.ns_payment) a.ns_payment = payment;
    if (a.ns_payment) a.ns_payment.index ??= bank(a.ns_payment);
  }
  for (const c of customers) {
    if (master && !clients.has(c.id) && (c.restored_name || offers.some((o: any) => o.owner === c.id || o.guest === c.id))) {
      clients.set(c.id, { id: c.id, name: c.restored_name || 'Клиент Telegram · ' + c.id.slice(-4), phone: 'Telegram' });
    }
    const rec = clients.get(c.id);
    if (rec) {
      rec.card = c.code.slice(0, 8).toUpperCase();
      rec.profile = master ? c.profile : { tag: c.profile.tag === 4 ? 4 : 0, personal: c.profile.personal };
      if (c.phone) rec.phone = '+7' + c.phone;
      rec.verified = !!c.phone;
    }
  }
  const urls = files.size ? await result(db.storage.from(bucket).createSignedUrls([...files], 3600)) : [];
  for (const a of visits)
    for (const f of a.ns_files)
      f.url = publicImage(f.path) ? f.path : urls.find((u: any) => u.path === f.path)?.signedUrl;
  return {
    master,
    today: local(Date.now()).slice(0, 10),
    me: { id: uid, code: me.code, verified: !!me.phone },
    preferences: me.preferences,
    profile: { ...config.profile, about: profile?.description || '' },
    appearance: config.appearance,
    rules: config.rules,
    payment: master && payment ? { ...payment, index: bank(payment) } : { amount: payment?.amount },
    // Older Mini App builds still resolve visit owners by index in the full list.
    clients: [...clients.values()].filter((c) => !splitHistory || !removed.has(c.id)),
    pastClients: splitHistory
      ? [...clients.values()].filter((c) => removed.has(c.id)).map((c) => ({ id: c.id, name: c.name }))
      : [],
    visits: visits.filter((a) => a.status !== 'archived'),
    offers: master
      ? offers
      : offers.map(({ id, status, goal, rate }: any) => ({ id, status, goal, rate, owner: uid })),
    ...windows,
    slots: master
      ? windows.slots
      : windows.slots.filter((w: any) => w.free || visits.some((a) => a.slot_id === w.id)),
    pauses: master ? windows.pauses : [],
    services: master
      ? windows.services
      : windows.services.filter((v: any) => v.is_active || visits.some((a) => a.service === v.name)),
    expenses,
    gallery,
    channel: master ? { ...config.channel, sync: Deno.env.get('NAILSPACE_CHANNEL_SYNC') === 'true' } : null,
    post: master ? config.publication : null,
    styles: master ? config.styles : null,
    reviews: reviews
      .filter((r: any) => master || r.review_approved)
      .map((r: any) => ({ ...r, hasPhoto: r.appointment_photos.some((p: any) => p.kind === 'review') })),
  };
}
async function validateCategory(id: unknown) {
  if (id == null) return;
  check(
    isId(id) &&
      (await result(db.from('services').select('id').eq('id', id).eq('is_active', true).maybeSingle())),
    'Услуга недоступна. Обновите прайс.',
  );
}
function imageBytes(input: string) {
  const parts = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(input);
  check(parts && parts[2].length < 14000000);
  const data = Uint8Array.from(atob(parts[2]), (c) => c.charCodeAt(0));
  check(
    data.length <= 10485760 &&
      ((parts[1] === 'jpeg' && data[0] === 255 && data[1] === 216) ||
        (parts[1] === 'png' && data[0] === 137) ||
        (parts[1] === 'webp' && data[0] === 82)),
  );
  return { data, ext: parts[1] === 'jpeg' ? 'jpg' : parts[1] };
}
async function upload(p: any, uid: string, master: boolean) {
  check(['wish', 'portfolio', 'file', 'channel'].includes(p.kind) && (master || p.kind === 'wish'));
  const { data, ext } = imageBytes(p.data);
  const folder = p.kind === 'channel' ? 'channel' : uid;
  const path = folder + '/' + crypto.randomUUID() + '.' + ext;
  const pub = p.kind === 'portfolio';
  if (pub) await validateCategory(p.service);
  const storage = db.storage.from(pub ? 'photos' : bucket);
  await result(storage.upload(path, data, { contentType: 'image/' + (ext === 'jpg' ? 'jpeg' : ext) }));
  if (pub)
    await result(
      db.from('portfolio_photos').insert({
        service_id: p.service ?? null,
        file_url: storage.getPublicUrl(path).data.publicUrl,
        sort_order: Date.now() % 1000000000,
      }),
    );
  if (p.kind === 'file') {
    check(isId(p.id) && ['before', 'ref', 'after'].includes(p.type));
    await result(db.from('ns_files').insert({ appointment_id: p.id, path, kind: p.type }));
  }
  return { path };
}
async function book(p: any, u: any, master: boolean) {
  const uid = String(u.id);
  let client: any = {
    chat_id: uid,
    client_name: myName(u),
    phone: 'Telegram',
    contact: u.username ? '@' + u.username : null,
  };
  if (master) {
    check(isId(p.person));
    client = await result(
      db.from('appointments').select('chat_id,client_name,phone,contact').eq('id', p.person).single(),
    );
    if (client.chat_id) await checkActive(client.chat_id);
  }
  const files = Array.isArray(p.files) ? p.files.slice(0, 5) : [];
  for (const path of files) {
    check(typeof path === 'string');
    if (path.startsWith(uid + '/') && /^[0-9]+\/[a-f0-9-]+\.(jpg|png|webp)$/.test(path)) continue;
    check(
      publicImage(path) &&
        (await result(db.from('portfolio_photos').select('id').eq('file_url', path).maybeSingle())),
    );
  }
  check(isId(p.slot) && isId(p.service) && number(p.min, 2000000, 1) && number(p.max, 2000000, 1));
  if (!master) check(number(p.amount, 1000000, 1), 'Предоплата пока не настроена. Напишите мастеру.');
  await expireHolds();
  const a = await result(
    db.rpc('ns_reserve', {
      p: {
        manual: master,
        chat: client.chat_id,
        name: client.client_name,
        phone: client.phone,
        contact: client.contact,
        comment: text(p.comment, 500),
        reward: master ? null : p.reward,
        service: p.service,
        slot: p.slot,
        files,
        min: p.min,
        max: p.max,
        amount: p.amount,
        defaultPay: paymentSettings(),
      },
    }),
  );
  const w = await result(db.from('slots').select('slot_time').eq('id', a.slot_id).single());
  const msg = formatMoscow(w.slot_time) + ' МСК · ' + a.service;
  if (master && a.chat_id) await push(a.chat_id, 0, 'Запись подтверждена', msg, 'my_bookings&visit=' + a.id);
  if (!master)
    await Promise.allSettled([
      push(
        MASTER_CHAT_ID,
        0,
        'Ожидается предоплата',
        a.client_name + '\n' + msg,
        'journal&visit=' + a.id,
        'clock',
      ),
      prefs(uid).then((p) => (p.on?.[1] === false ? undefined : sendPaymentMessage(uid, a))),
    ]);
  return { id: a.id };
}
async function change(p: any, u: any, m: boolean) {
  const uid = String(u.id);
  switch (p.op) {
    case 'load':
      return load(u, m, false, p.directoryVersion === 2);
    case 'upload':
      return upload(p, uid, m);
    case 'preferences': {
      const { on, lead, quiet, liked } = p;
      check(
        Array.isArray(on) &&
          on.length === 6 &&
          on.every((v) => typeof v === 'boolean') &&
          [30, 60, 120, 1440].includes(lead),
      );
      await result(
        db
          .from('ns_clients')
          .update({
            preferences: {
              on,
              lead,
              quiet: !!quiet,
              ...(m
                ? {
                    cashReminder:
                      typeof p.cashReminder === 'boolean'
                        ? p.cashReminder
                        : (await prefs(uid)).cashReminder !== false,
                  }
                : {}),
              announcements:
                typeof p.announcements === 'boolean'
                  ? p.announcements
                  : (await prefs(uid)).announcements !== false,
              liked: Array.isArray(liked) ? liked.filter(isId).slice(0, 200) : [],
            },
          })
          .eq('id', uid),
      );
      return;
    }
    case 'book':
      return book(p, u, m);
    case 'report':
      check(!m && (await submitPayment(p.id, uid)), 'Бронь истекла или уже обработана.');
      return;
    case 'review': {
      check(
        !m && number(p.rating, 5, 1) && (await reviewEligibility(p.id, uid)),
        'Отзыв уже опубликован или недоступен.',
      );
      let path: string | undefined;
      const storage = db.storage.from(bucket);
      if (p.photo) {
        const { data, ext } = imageBytes(p.photo);
        path = 'reviews/' + crypto.randomUUID() + '.' + ext;
        await result(storage.upload(path, data, { contentType: 'image/' + (ext === 'jpg' ? 'jpeg' : ext) }));
      }
      const published = await publishReview(p.id, uid, p.rating, text(p.text, 1200), path);
      if (!published && path) await storage.remove([path]);
      check(published, 'Отзыв уже опубликован или недоступен.');
      return;
    }
    case 'cancel':
      if (!m) {
        check(await cancelBooking(p.id, uid), 'Запись уже закрыта.');
        return;
      }
      break;
    case 'test':
      await tg('sendMessage', {
        chat_id: uid,
        ...notice(
          'Тестовое напоминание NailSpace',
          ['Здесь будут приходить уведомления о визитах.'],
          [[button('Открыть', m ? 'calendar' : 'my_bookings')]],
          'clock',
        ),
      });
      return;
  }
  check(m, 'Только для мастера.');
  switch (p.op) {
    case 'mailStatus':
    case 'mailPreview':
    case 'mailConfirm':
    case 'mailTest':
    case 'mailStop':
      return broadcast(p);
    case 'cancel':
    case 'move': {
      const a = await result(
        db.rpc('ns_adjust', {
          p_id: p.id,
          p_slot: p.slot,
          p_close: !!p.close,
          p_dest: p.op === 'move' ? p.dest : null,
        }),
      );
      const when = p.dest
        ? formatMoscow(
            (await result(db.from('slots').select('slot_time').eq('id', p.dest).single())).slot_time,
          )
        : '';
      await push(
        a.chat_id,
        2,
        p.dest ? 'Визит перенесён' : 'Запись отменена',
        a.service +
          ' ' +
          when +
          (!p.dest && a.prepayment_amount ? ' · По вопросу возврата свяжитесь с мастером.' : ''),
        p.dest ? 'my_bookings&visit=' + p.id : 'my_bookings',
        p.dest ? 'move' : 'warning',
      );
      return;
    }
    case 'approve':
      check(await approvePayment(p.id), 'Перевод уже обработан.');
      return;
    case 'decline':
      check(await cancelBooking(p.id, undefined, true), 'Перевод уже обработан.');
      return;
    case 'finish':
    case 'confirm': {
      const finish = p.op === 'finish';
      const old = await result(
        db
          .from('appointments')
          .select('prepayment_amount,payment_confirmed_at,slots!inner(slot_time)')
          .eq('id', p.id)
          .single(),
      );
      if (finish)
        check(
          number(p.sum, 9999999) && Date.parse(old.slots.slot_time) <= Date.now(),
          'Завершить визит можно после его начала.',
        );
      const row = await result(
        db
          .from('appointments')
          .update(
            finish
              ? {
                  status: 'completed',
                  price: p.sum + (old.payment_confirmed_at ? Number(old.prepayment_amount) : 0),
                  completed_at: new Date().toISOString(),
                }
              : { status: 'confirmed' },
          )
          .eq('id', p.id)
          .eq('slot_id', p.slot)
          .in('status', finish ? ['confirmed', 'new'] : ['new'])
          .select('chat_id,service')
          .maybeSingle(),
      );
      check(row, 'Запись уже обработана.');
      if (finish && row.chat_id) {
        const queue = await result(db.from('ns_rewards').select('id').eq('source', p.id));
        if (queue.length)
          await push(MASTER_CHAT_ID, 4, 'Новый бонус', 'Нужно проверить начисление.', 'loyalty', 'heart');
      } else if (!finish)
        await push(
          row.chat_id,
          0,
          'Визит подтверждён',
          row.service + ' · ' + formatMoscow(old.slots.slot_time),
          'my_bookings&visit=' + p.id,
        );
      return;
    }
    case 'schedule': {
      check(Array.isArray(p.changes) && p.changes.length <= 10000);
      const services = await result(db.from('services').select('price_min').eq('is_active', true));
      const min = Math.min(...services.map((v: any) => v.price_min));
      for (const w of p.changes) {
        check(
          ['available', 'closed'].includes(w.status) && /^\d{4}-\d\d-\d\dT\d\d:\d\d:00\+03:00$/.test(w.time),
        );
        const h = w.hot;
        if (h)
          check(
            number(h.up, 1) &&
              number(h.unit, 1) &&
              number(h.v, h.unit ? (h.up ? 99999 : min - 1) : h.up ? 100 : 99, 1) &&
              /^(#[0-9a-f]{6}|linear-gradient\(135deg,#[0-9a-f]{6},#[0-9a-f]{6}\))$/i.test(h.color),
            'Проверьте размер скидки и цвет.',
          );
      }
      await result(db.rpc('ns_schedule', { p_changes: p.changes, p_add: p.add, p_remove: p.remove }));
      return;
    }
    case 'payment': {
      check(
        number(p.index, 2) &&
          number(p.amount, 1000000, 1) &&
          text(p.recipient) &&
          /^[+()0-9 -]{10,24}$/.test(p.details) &&
          [10, 11].includes(p.details.replace(/\D/g, '').length),
      );
      await put('payment', {
        amount: p.amount,
        details: p.details,
        recipient: text(p.recipient),
        bank: recipients[p.index],
        index: p.index,
      });
      return;
    }
    case 'appearance': {
      const season = p.season ?? (await setting('appearance'))?.season ?? 0;
      check(Number.isInteger(season) && season >= 0 && season <= 3);
      check(number(p.skin, 5) && [14, 24, 30].includes(p.radius));
      await put('appearance', {
        season,
        skin: p.skin,
        radius: p.radius,
        motion: !!p.motion,
        haptic: !!p.haptic,
      });
      return;
    }
    case 'profile': {
      check(text(p.name) && text(p.city) && text(p.nick));
      await put('profile', {
        name: text(p.name, 32),
        nick: text(p.nick, 40),
        city: text(p.city, 32),
        cover: isId(p.cover) ? p.cover : null,
      });
      await result(db.from('master_profile').upsert({ id: 1, description: text(p.about, 2000) }));
      return;
    }
    case 'service': {
      check(
        text(p.name) && number(p.low, 999999, 1) && number(p.high, 999999, p.low) && number(p.len, 720, 5),
      );
      const v = { name: text(p.name), price_min: p.low, price_max: p.high, duration_hours: p.len / 60 };
      await result(
        p.id
          ? db.from('services').update(v).eq('id', p.id)
          : db.from('services').insert({ ...v, sort_order: Date.now() % 1000000000 }),
      );
      return;
    }
    case 'order': {
      check(p.ids.length && p.ids.every(isId));
      const services = await result(db.from('services').select('id'));
      check(
        p.ids.every((id: string) => services.some((s: any) => s.id === id)) &&
          new Set(p.ids).size === p.ids.length,
      );
      await Promise.all(
        services.map((v: any) =>
          result(
            db
              .from('services')
              .update({ sort_order: p.ids.indexOf(v.id), is_active: p.ids.includes(v.id) })
              .eq('id', v.id),
          ),
        ),
      );
      return;
    }
    case 'photo':
      check(isId(p.id));
      if (!p.remove) {
        check(p.service !== undefined);
        await validateCategory(p.service);
      }
      await result(
        p.remove
          ? db.from('portfolio_photos').delete().eq('id', p.id)
          : db
              .from('portfolio_photos')
              .update({ service_id: p.service })
              .eq('id', p.id)
              .select('id')
              .single(),
      );
      return;
    case 'moderate':
      await result(
        db
          .from('appointments')
          .update({ review_approved: !!p.show })
          .eq('id', p.id)
          .not('review_published_at', 'is', null),
      );
      return;
    case 'expense':
      check(number(p.sum, 9999999, 1) && text(p.label));
      await result(db.from('ns_expenses').insert({ label: text(p.label, 60), sum: p.sum }));
      return;
    case 'unexpense':
      await result(db.from('ns_expenses').delete().eq('id', p.id));
      return;
    case 'client': {
      const { tag, birthday, note, personal } = p;
      check(
        number(tag, 4) && (!personal || (number(personal.invite, 50, 1) && number(personal.visits, 50, 1))),
      );
      check(/^(site:)?[0-9]{1,24}$/.test(p.id));
      await checkActive(p.id);
      await result(
        db.from('ns_clients').upsert({
          id: p.id,
          profile: { tag, birthday: text(birthday, 10), note: text(note, 200), personal },
        }),
      );
      return;
    }
    case 'rules':
      check(number(p.goal, 10, 3) && number(p.inviteRate, 50, 1) && number(p.stampRate, 50, 1));
      await put('rules', {
        goal: p.goal,
        loyaltyOn: !!p.loyaltyOn,
        inviteRate: p.inviteRate,
        stampRate: p.stampRate,
      });
      return;
    case 'decide': {
      const r = await result(db.rpc('ns_decide', { p_id: p.id, p_accept: !!p.accept }));
      await push(
        r.owner,
        4,
        p.accept ? 'Скидка доступна' : 'Заявка рассмотрена',
        p.accept ? 'Ваша скидка ' + r.rate + '% на запись по обычной цене.' : 'Мастер отклонил начисление.',
        'rewards',
        p.accept ? 'heart' : 'chat',
      );
      return;
    }
    case 'styles':
      check(JSON.stringify(p.value).length < 50000);
      await put('styles', p.value);
      return;
    case 'connect':
      await connect(text(p.handle));
      return;
    case 'shareCard':
      return shareCard({
        title: text(p.title, 60),
        contact: text(p.contact, 50),
        period: p.period,
        start: p.start,
        hotOnly: !!p.hotOnly,
        cover: p.cover,
        snapshot: p.snapshot,
        toSelf: p.toSelf === true,
      });
    case 'publish':
      await publish({
        style: p.style,
        cover: p.cover,
        snapshot: p.snapshot,
        box: p.box,
        path: p.path,
        contact: text(p.contact, 50),
        title: text(p.title, 60),
        hotOnly: !!p.hotOnly,
        auto: !!p.auto,
        start: p.start,
        period: p.period,
      });
      return;
    case 'update':
      await publish(null);
      return;
    case 'auto': {
      const post = await setting('publication');
      check(post?.message);
      await put('publication', { ...post, auto: !!p.enabled });
      return;
    }
    default:
      throw new Notice('Обновите Mini App.');
  }
}
export async function studio(p: any) {
  const user = await validateInitData(p.initData);
  if (!user) return json({ error: 'Откройте NailSpace заново через Telegram.' }, 401);
  const master = String(user.id) === MASTER_CHAT_ID;
  try {
    const value = await change(p, user, master);
    return json(value || { ok: true });
  } catch (e: any) {
    const msg = e.message || '';
    if (!(e instanceof Notice)) console.error('Studio operation failed', p.op, e.code);
    return json(
      {
        error:
          e instanceof Notice
            ? msg
            : msg.includes('NS_VERIFY')
              ? 'Обеим участницам нужно подтвердить телефон в чате бота командой /phone.'
              : msg.includes('NS_RESTRICTED')
                ? 'Для записи свяжитесь с мастером.'
                : msg.includes('NS_REWARD')
                  ? 'Скидка недоступна. Обновите карту клиента.'
                  : msg.includes('NS_PRICE')
                    ? 'Цена изменилась. Выберите время заново.'
                    : msg.includes('NS_HOLD')
                      ? 'Сначала завершите текущую бронь.'
                      : msg.includes('NS_CONFLICT')
                        ? 'Время занято или расписание изменилось. Обновите график.'
                        : 'Не удалось сохранить. Обновите данные и повторите.',
      },
      409,
    );
  }
}
