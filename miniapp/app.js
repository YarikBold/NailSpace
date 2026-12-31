(() => {
  const root = document.getElementById('ns-demo'),
    $ = (q) => root.querySelector(q),
    app = $('#ns-app'),
    body = $('#ns-content'),
    nav = $('nav'),
    layer = $('#ns-layer'),
    tip = $('#ns-tip');
  const esc = (v) =>
    String(v)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  const I = (n, s = 20) =>
    `<i data-lucide="${n}" width="${s}" height="${s}" stroke-width="2.1" aria-hidden="true"></i>`;
  const b = (act, label, c = 'action', extra = '') =>
    `<button type="button" class="${c} cursor-interaction" data-go="${act}" ${extra}>${label}</button>`;
  const act = (a, l, c = '') => b(a, l, 'action ' + c);
  const head = (t, a = '') => `<div class="between"><h1>${t}</h1>${a}</div>`;
  const logo = '<img class="monogram" src="./signature.webp" alt="NailSpace" width="44" height="44">';
  const arrow = I('chevron-right', 17);
  const row = (a, l, sub, left = '', right = arrow) =>
    b(a, `${left}<span class="grow">${l}<small>${sub}</small></span>${right}`, 'line');
  const wave = `<svg aria-hidden="true" class="wave" viewBox="0 0 300 220" preserveAspectRatio="none" fill="none" stroke="currentColor" opacity=".24">${Array.from({ length: 18 }, (_, i) => `<path stroke-width=".75" d="M-10 ${185 + i * 5} C 120 ${290 - i * 8} 195 ${180 + i * 5} 234 ${95 - i * 3} S 330 ${65 - i * 6} 350 0"/>`).join('')}<path fill="currentColor" d="M231 22Q232 37 245 38Q232 39 231 54Q229 39 217 38Q229 37 231 22M260 15Q261 24 268 24Q261 25 260 33Q259 25 252 24Q259 24 260 15"/></svg>`;
  const telegram = window.Telegram?.WebApp;
  const endpoint = 'https://dteggoslnxkwzjbsfuul.supabase.co/functions/v1/telegram_webhook';
  const localTime = (time = Date.now()) => new Date(new Date(time).getTime() + 10800000).toISOString();
  const nowMinutes = () => mins(localTime().slice(11, 16));
  const today = localTime().slice(0, 10),
    [year, month, date] = today.split('-').map(Number);
  const daysFrom = (time) =>
    Math.round((Date.parse(localTime(time).slice(0, 10)) - Date.parse(today)) / 86400000);
  const isoDay = (d) => new Date(Date.parse(today) + d * 86400000).toISOString().slice(0, 10);
  const fullTime = (x) => isoDay(x.d) + 'T' + x.t + ':00+03:00';
  const people = [],
    reviews = [],
    photos = [],
    publicPics = new Set(),
    fileMap = new Map();
  const phone = (i) => people[i][3];
  const serviceIds = [],
    imageIds = [],
    imageKeys = [],
    clientIds = [];
  let raw,
    loading = false,
    previewMode = false,
    savedAppearance,
    owner = 0,
    liveReady = false;
  const humanError = 'Ошибка соединения. Обновите данные и повторите.';
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  async function api(op, v = {}) {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...v, action: 'studio', op, initData: telegram?.initData }),
      signal: AbortSignal.timeout?.(op === 'load' ? 18000 : 35000),
    });
    const data = await res.json();
    if (!res.ok || data.error) throw new Error(data.error || humanError);
    return data;
  }
  const register = (url, key = url) => {
    const i = imageKeys.indexOf(key);
    if (i >= 0) {
      photos[i] = url;
      return i;
    }
    imageKeys.push(key);
    return photos.push(url) - 1;
  };
  const imageUrl = (src) =>
    src?.startsWith('https://') ? src : /^work\d+\.jpg$/.test(src) ? '../' + src : './signature.webp';
  const receiver = (p) => ({
    name: bankNames[p.index ?? 1],
    number: p.details || '',
    person: p.recipient || '',
  });
  function populate(data, first = false) {
    if (data.today !== today) {
      if (localTime().slice(0, 10) !== today) {
        location.reload();
        return;
      }
      throw new Error('Проверьте время на устройстве.');
    }
    raw = data;
    if (previewMode)
      data = {
        ...data,
        clients: [{ id: data.me.id, name: 'Предпросмотр', phone: 'Telegram' }],
        visits: [],
        offers: [],
        expenses: [],
        preferences: {},
        reviews: data.reviews.filter((r) => r.review_approved),
      };
    const active = s.slots[s.target]?.uid,
      pic = imageKeys[s.pic],
      was = s.chosen ? serviceIds[s.sel] : null;
    s.role = data.master && !previewMode ? 0 : 1;
    const prefs = data.preferences || {};
    savedAppearance = { skin: 0, season: 0, motion: true, haptic: true, radius: 24, ...data.appearance };
    Object.assign(s, savedAppearance, data.rules, {
      amount: data.payment?.amount || 0,
      bank: data.payment?.index ?? 1,
      about: data.profile.about || '',
      name: data.profile.name || 'nail space',
      nick: data.profile.nick || '@n_s_les',
      city: data.profile.city || 'Липецк',
    });
    if (first) s.contact = s.nick;
    if (data.payment?.details) s.banks[s.bank] = receiver(data.payment);
    serviceIds.splice(0, Infinity, ...data.services.map((v) => v.id));
    s.services = data.services.map((v) => [
      v.name,
      Number(v.price_min),
      Math.round(v.duration_hours * 60),
      Number(v.price_max ?? v.price_min),
    ]);
    s.order = serviceIds.map((_, i) => i).filter((i) => data.services[i].is_active);
    if (!s.order.length && ['times', 'check'].includes(s.page)) s.page = 'book';
    s.sel = s.order.includes(serviceIds.indexOf(was)) ? serviceIds.indexOf(was) : s.order[0];
    if (!s.order.includes(serviceIds.indexOf(was))) s.chosen = false;
    s.gallery = [];
    publicPics.clear();
    s.matches = {};
    s.liked = [];
    for (const p of data.gallery) {
      const n = register(imageUrl(p.file_url), p.file_url);
      imageIds[n] = p.id;
      s.gallery.push(n);
      publicPics.add(n);
      s.matches[n] = serviceIds.indexOf(p.service_id);
      if (prefs.liked?.includes(p.id)) s.liked.push(n);
    }
    s.cover = imageIds.indexOf(data.profile.cover || null);
    if (!s.gallery.includes(s.cover)) s.cover = -1;
    s.pic = imageKeys.indexOf(pic);
    if (!s.gallery.includes(s.pic) && s.pic !== s.background) s.pic = s.gallery[0] ?? -1;
    if (!s.gallery.length && !s.background && withPic(s.theme)) theme(2);
    if (first && data.styles) {
      s.styles = data.styles.styles || [];
      s.favThemes = data.styles.favThemes || [];
    }
    s.quiet[s.role] = prefs.quiet ?? true;
    if (!s.role) s.cashReminder = prefs.cashReminder !== false;
    s.announcements = prefs.announcements !== false;
    s.notices[s.role] = prefs.on || [true, true, true, true, true, true];
    s.lead[s.role] = prefs.lead || 60;
    s.post = data.post?.message ? data.post : null;
    if (first) s.auto = !!data.channel?.sync && (s.post?.auto ?? true);
    people.length = 0;
    clientIds.length = 0;
    s.notes = {};
    s.personal = {};
    s.birthdays = [];
    s.tags = [];
    s.cancels = [];
    for (const c of [...data.clients, ...(s.role ? [] : data.pastClients || [])]) {
      const i = people.length,
        p = c.profile || {};
      clientIds.push(c.id);
      people.push([
        esc(c.name || 'Клиент'),
        esc(
          (c.name || 'К')
            .split(/\s+/)
            .slice(0, 2)
            .map((j) => j[0])
            .join('')
            .toUpperCase(),
        ),
        esc(c.contact || '—'),
        esc(c.phone || 'Telegram'),
        '',
      ]);
      s.notes[i] = p.note || '';
      s.personal[i] = p.personal;
      s.birthdays[i] = p.birthday || '';
      s.tags[i] = p.tag ?? 0;
      s.cancels[i] = 0;
    }
    owner = clientIds.indexOf(data.me.id);
    s.offers = data.offers
      .map((r) => ({
        ...r,
        owner: clientIds.indexOf(r.owner),
        guest: clientIds.indexOf(r.guest),
        kind: r.goal ? 'visits' : 'invite',
      }))
      .filter((r) => r.owner >= 0);
    reviews.length = 0;
    s.removed = [];
    for (const r of data.reviews) {
      if (!r.review_approved) s.removed.push(reviews.length);
      reviews.push([-1, r.review_rating, esc(r.review_text || ''), r.id, r.hasPhoto]);
    }
    s.slots = data.slots.map((w) => ({
      uid: w.id,
      d: daysFrom(w.slot_time),
      t: localTime(w.slot_time).slice(11, 16),
      closed: w.status === 'closed',
      hot: w.hot || undefined,
      room: w.room,
      taken: w.status === 'booked',
    }));
    s.breaks = data.pauses.map((w) => ({
      uid: w.id,
      d: daysFrom(w.starts),
      t: localTime(w.starts).slice(11, 16),
      duration: w.duration,
      pause: true,
    }));
    s.expenses = data.expenses.map((w) => ({ ...w, d: daysFrom(w.created_at) }));
    s.history = [];
    wishes.clear();
    archives.clear();
    attachments.clear();
    for (const a of data.visits) {
      const i = clientIds.indexOf(a.person),
        t = localTime(a.slots.slot_time).slice(11, 16),
        d = daysFrom(a.slots.slot_time);
      let svc = s.services.findIndex((v) => v[0] === a.service);
      if (svc < 0)
        svc = s.services.push([a.service, Number(a.price), a.ns_minutes || 150, Number(a.price)]) - 1;
      if (a.status === 'canceled') {
        s.cancels[i]++;
        continue;
      }
      const files = {},
        refs = [];
      for (const f of a.ns_files) {
        if (!f.url) continue;
        const j = register(imageUrl(f.url), f.path);
        if (f.kind === 'wish') refs.push(j);
        else files[['before', 'ref', 'after'].indexOf(f.kind)] = j;
      }
      let x = s.slots.find((w) => w.uid === a.slot_id);
      if (a.status === 'completed') {
        if (x) Object.assign(x, { done: true, svc, duration: a.ns_minutes || 150 });
        const h = {
          id: a.id,
          visitDay: d,
          d: daysFrom(a.completed_at || a.slots.slot_time),
          person: i,
          t,
          svc,
          sum: Number(a.price),
          label: a.service,
          advance: a.payment_confirmed_at ? +a.prepayment_amount : 0,
          reviewable: !a.review_published_at && a.review_approved !== false,
        };
        s.history.push(h);
        archives.set(h, { 1: refs[0], ...files });
        continue;
      }
      if (!x) {
        x = { uid: a.slot_id, d, t };
        s.slots.push(x);
      }
      const pay = a.ns_payment || data.payment || {},
        h = a.ns_quote?.hot,
        lo = a.ns_quote?.min ?? Number(a.price),
        hi = a.ns_quote?.max ?? lo;
      const quote = {
        min: lo,
        max: hi,
        price: hi === lo ? money(lo) : lo + '–' + money(hi),
        label: h ? (a.ns_bonus ? 'По карте ' : 'Горячее окно ') + hotLabel(h) : '',
      };
      Object.assign(x, {
        person: i,
        appointment: a.id,
        svc,
        quote,
        pending: a.status !== 'confirmed',
        duration: a.ns_minutes || 150,
        comment: a.comment,
      });
      if (a.prepayment_amount)
        x.deposit = {
          amount: Number(a.prepayment_amount),
          status:
            a.status === 'awaiting_payment' ? 'hold' : a.status === 'payment_review' ? 'review' : 'accepted',
          until: Date.parse(a.payment_expires_at),
          bank: pay.index ?? 1,
          receiver: receiver(pay),
          price: quote.price,
          label: a.service,
          min: lo,
        };
      wishes.set(x, refs);
      attachments.set(x, files);
    }
    s.history.sort((a, b) => b.d - a.d || b.t.localeCompare(a.t));
    if (active) s.target = s.slots.findIndex((w) => w.uid === active);
    if (!s.chosen && ['times', 'check'].includes(s.page)) s.page = 'book';
    if (first) {
      const screen = new URLSearchParams(location.search).get('screen');
      const target = screen === 'my_bookings' ? 'mine' : screen;
      s.page =
        pages[s.role].includes(target) && !['times', 'transfer', 'check', 'bankedit'].includes(target)
          ? target
          : s.role
            ? 'book'
            : 'home';
      if (s.role) s.day = daysAll.find((d) => free(d, s.sel).length) ?? 0;
    }
    liveReady = true;
  }
  async function refresh(first = false) {
    const data = await api('load', { directoryVersion: 2 });
    populate(data, first);
  }
  function failure(err) {
    const msg =
      err instanceof TypeError || err?.name === 'TimeoutError' ? humanError : err.message || humanError;
    if (!liveReady) {
      body.innerHTML =
        '<section><div class="panel stack"><h2>NailSpace</h2><p>' +
        esc(msg) +
        '</p>' +
        act('retry', 'Обновить', 'primary') +
        '</div></section>';
    } else if (layer.firstChild) error(msg);
    else note(msg);
  }
  async function task(fn) {
    if (loading) return;
    loading = true;
    app.setAttribute('aria-busy', 'true');
    try {
      await fn();
    } catch (err) {
      failure(err);
    } finally {
      loading = false;
      app.removeAttribute('aria-busy');
    }
  }
  async function boot() {
    const splash = $('#ns-splash');
    const start = performance.now();
    try {
      await openStudio();
      if (splash && liveReady) {
        const visuals = [...body.querySelectorAll('img')].slice(0, 4).map((image) => image.decode?.());
        await Promise.all([
          Promise.race([Promise.allSettled([document.fonts.ready, ...visuals]), wait(1350)]),
          wait(reduced() ? 0 : Math.max(0, 1150 - (performance.now() - start))),
        ]);
      }
    } finally {
      if (splash) {
        if (!reduced() && liveReady) {
          splash.classList.add('leaving');
          await wait(320);
        }
        splash.remove();
      }
    }
  }
  async function openStudio() {
    telegram?.ready();
    telegram?.expand();
    if (telegram?.isVersionAtLeast?.('6.9')) telegram.setHeaderColor?.('#0c0e14');
    if (!telegram?.initData) {
      body.innerHTML =
        '<section><div class="surface stack">' +
        logo +
        '<h1>NailSpace</h1><p>Откройте онлайн-запись в Telegram.</p><a class="action bright" href="' +
        bookingURL +
        '">Открыть бота</a></div></section>';
      return;
    }
    await refresh(true);
    const params = new URLSearchParams(location.search);
    const screen = params.get('screen'),
      appointment = params.get('visit');
    if (s.role && screen === 'feedback') {
      feedbackId = appointment;
      s.page = 'feedback';
    }
    if (!s.role && screen === 'checkout') s.page = 'home';
    if (s.page === 'journal') {
      if (params.get('tab') === 'done' || s.history.some((y) => y.id === appointment)) journalTab = 2;
      else if (appointment && s.slots.some((x) => x.appointment === appointment && x.d < 0)) journalTab = 1;
    }
    draw(false);
    if (appointment && (s.page === 'journal' || s.page === 'mine')) {
      const match = s.slots.find((x) => x.appointment === appointment && (!s.role || x.person === owner));
      const done = s.history.find((y) => y.id === appointment && (!s.role || y.person === owner));
      if (match) visit(match);
      else if (done) journalReceipt(done);
      else note('Запись отменена или недоступна');
    }
    if (!s.role && screen === 'checkout') {
      const a = raw.visits.find((a) => a.id === appointment);
      const n = s.slots.findIndex((x) => x.appointment === appointment);
      if (a?.status === 'confirmed' && a.slot_id === params.get('slot') && n >= 0) visit(s.slots[n]);
      else if (a?.status === 'completed')
        sheet(
          'Визит уже в кассе',
          '<p>' +
            esc(a.service) +
            ' · ' +
            money(Number(a.price)) +
            '</p>' +
            act('cash', 'Открыть кассу', 'primary'),
        );
      else
        sheet(
          'Запись изменилась',
          '<p>Запись перенесена или больше недоступна.</p>' + act('calendar', 'К графику', 'primary'),
        );
    }
  }

  const dateOf = (d) => new Date(year, month - 1, date + d, 12);
  const daysAll = Array.from({ length: 371 }, (_, i) => i),
    week = daysAll.slice(0, 7);
  const dates = daysAll.map((i) => ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'][dateOf(i).getDay()]);
  const datesFull = daysAll.map((i) =>
    dateOf(i).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' }),
  );
  const monthOf = (d) => (dateOf(d).getFullYear() - year) * 12 + dateOf(d).getMonth() - month + 1;
  const dateLabel = (d) =>
    datesFull[d] ?? dateOf(d).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });

  const per = (n, one, two, many) =>
    n % 100 >= 11 && n % 100 <= 14 ? many : n % 10 === 1 ? one : n % 10 > 1 && n % 10 < 5 ? two : many;
  const mins = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  const clock = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  const money = (n) => n.toLocaleString('ru-RU') + ' ₽';
  const s = {
    role: 0,
    page: 'home',
    amount: 200,
    bank: 1,
    banks: ['Сбер', 'Альфа-Банк', 'Т-Банк'].map((name, i) => ({ name, number: '', person: '' })),
    day: 0,
    sel: 0,
    theme: 3,
    format: 0,
    period: 3,
    title: 'Свободные окошки',
    contact: '@n_s_les',
    layout: 5,
    font: 5,
    removed: [],
    slots: [],
    name: 'nail space',
    nick: '@n_s_les',
    city: 'Липецк',
    about: 'Маникюр в Липецке. Люблю чистый френч, мягкие формы и деликатный дизайн.',
    gallery: [],
    pic: 0,
    subtitle: 'Маникюр · Липецк',
    qr: true,
    align: 0,
    size: 1,
    caps: true,
    shade: 28,
    crop: 50,
    ink: '#ffffff',
    gold: '#ffd48c',
    bg: '#100f18',
    bodyfont: 1,
    section: 0,
    cashperiod: 2,
    calMode: 0,
    step: 30,
    m: 0,
    start: 0,
    slide: 0,
    services: [],
    order: [],
    history: [],
    notes: {},
    cover: -1,
  };
  Object.assign(s, {
    badgeLogo: false,
    motion: true,
    haptic: true,
    skin: 0,
    hidden: false,
    night: false,
    breaks: [],
    tags: [],
    birthdays: [],
    cancels: [],
    filter: 0,
    liked: [],
    matches: {},
    expenses: [],
    ledger: 0,
    personal: {},
    loyaltyOn: true,
    inviteRate: 10,
    stampRate: 15,
    goal: 6,
    rewardMode: 0,
    offers: [],
    useBonus: false,
    notices: [
      [true, true, true, true, true, true],
      [true, true, true, true, true, true],
    ],
    lead: [60, 1440],
    quiet: [true, true],
    log: [],
    auto: true,
    hotOnly: false,
    qrpos: 1,
    zoom: 100,
    blur: 0,
    left: 50,
    styles: [],
    favThemes: [3],
    showFaves: false,
  });

  const pages = [
    [
      'home',
      'journal',
      'calendar',
      'people',
      'profile',
      'poster',
      'reviews',
      'services',
      'cash',
      'editor',
      'portfolio',
      'deposits',
      'bankedit',
      'loyalty',
      'settings',
      'alerts',
      'broadcast',
      'channel',
    ],
    ['book', 'mine', 'times', 'check', 'reviews', 'transfer', 'rewards', 'alerts', 'collection'],
  ];
  const preset = { accent: '#306beb', radius: 24 };

  const service = (i) => esc(s.services[i][0]);
  const duration = (i) => {
    const t = s.services[i][2];
    return [t >= 60 ? Math.floor(t / 60) + ' ч' : '', t % 60 ? (t % 60) + ' мин' : '']
      .filter(Boolean)
      .join(' ');
  };
  const price = (i) => {
    const [, min, , max] = s.services[i];
    return min === max ? money(min) : min.toLocaleString('ru-RU') + '–' + money(max);
  };
  const shortest = () => s.order.reduce((i, j) => (s.services[j][2] < s.services[i][2] ? j : i), s.order[0]);
  const minLen = () => s.services[shortest()]?.[2] ?? Infinity;
  const busy = (x) => x.person != null;
  const daySlots = (d) => s.slots.filter((x) => x.d === d).sort((a, b) => mins(a.t) - mins(b.t));
  const end = (x) => mins(x.t) + (x.duration || s.services[x.svc][2]);
  const overlaps = (x, len, except = null) =>
    s.breaks.find((y) => y.d === x.d && mins(y.t) < mins(x.t) + len && end(y) > mins(x.t)) ||
    s.slots.find(
      (y) =>
        y !== except &&
        (busy(y) || y.done) &&
        y.d === x.d &&
        mins(y.t) < mins(x.t) + len &&
        end(y) > mins(x.t),
    );
  const fits = (x, i, except) =>
    (s.services[i] != null || !!except?.duration) &&
    !busy(x) &&
    !x.done &&
    !x.closed &&
    !x.taken &&
    x.d >= 0 &&
    (x.d || mins(x.t) > nowMinutes()) &&
    (!s.role || x.room >= s.services[i][2]) &&
    mins(x.t) + (except?.duration || s.services[i][2]) <= 1440 &&
    !overlaps(x, except?.duration || s.services[i][2], except);
  const free = (d, i = shortest()) => daySlots(d).filter((x) => fits(x, i));
  const visits = (d) => daySlots(d).filter(busy);
  const id = (x) => s.slots.indexOf(x);
  const ordered = () => s.slots.filter(busy).sort((x, y) => x.d - y.d || mins(x.t) - mins(y.t));
  const upcoming = (x) => x.d > 0 || (x.d === 0 && mins(x.t) >= nowMinutes());
  const payments = () => s.history;
  const total = (rows) => rows.reduce((v, r) => v + r.sum, 0);
  const history = (i) => payments().filter((y) => y.person === i);
  const field = (label, k, value, max = 48, type = 'text') =>
    `<label>${label}<input type="${type}" id="ns-${k}" value="${esc(value)}" maxlength="${max}"></label>`;
  const val = (k) => $('#ns-' + k).value.trim();
  const compact = (a, t, c = '') => act(a, t, 'tiny ' + c);
  const iconBtn = (a, n, l) => b(a, I(n, 18), 'round', 'aria-label="' + l + '"');
  const sub = (t, a = '') => `<div class="between"><h3>${t}</h3>${a}</div>`;
  const img = (i, c = 'photo') => `<img class="${c}" src="${photos[i]}" alt="Работа NailSpace ${i + 1}">`;
  const brand = () => (photos[s.cover] ? img(s.cover, 'round') : logo);
  const strip = (list = s.gallery.slice(0, 4), act = 'zoom') =>
    `<div class="photoStrip">${list.map((i) => b(act + i, img(i), '', act === 'usepic' ? 'aria-pressed="' + (s.pic === i) + '"' : '')).join('')}</div>`;
  const empty = (t) => `<p class="panel soft">${t}</p>`;
  const segments = (a, labels, v) =>
    `<div class="${labels.length === 2 ? 'pair' : labels.length === 4 ? 'trio four' : 'trio'} segments">${labels.map((l, i) => b(a + i, l, '', `aria-pressed="${i === v}"`)).join('')}</div>`;
  const visible = () => reviews.filter((r, i) => !s.removed.includes(i));
  const rating = () =>
    visible().length
      ? '★ ' +
        (visible().reduce((a, r) => a + r[1], 0) / visible().length).toFixed(1).replace('.', ',') +
        ' · ' +
        visible().length +
        ' ' +
        per(visible().length, 'оценка', 'оценки', 'оценок')
      : 'Пока нет оценок';
  function calendar(counts = false) {
    const a = counts ? 0 : Math.min(364, Math.floor(s.day / 7) * 7);
    return `<div class="days">${daysAll
      .slice(a, a + 7)
      .map((d) =>
        b(
          (counts ? 'date' : 'day') + d,
          `<small>${dates[d]}</small>${counts ? free(d).length : dateOf(d).getDate()}`,
          '',
          `aria-label="${datesFull[d]}, доступно ${free(d, counts ? shortest() : s.sel).length}" aria-pressed="${d === (counts ? 0 : s.day)}"${s.role && !counts && !free(d, s.sel).length ? ' disabled' : ''}`,
        ),
      )
      .join('')}</div>`;
  }
  let journalTab = 0;
  function journalReceipt(y) {
    const i = y.person;
    sheet(
      'Завершённый визит',
      `<div class="panel stack person">${ornament()}<div class="row">${avatar(i)}<div><h3>${people[i][0]}</h3><span class="status free">${I('check', 14)}Оплачено</span></div></div>
      <div class="pair">${fact('calendar-days', 'Дата', dateLabel(y.visitDay))}${fact('clock', 'Время', y.t)}${fact('sparkles', 'Услуга', esc(y.label))}${fact('wallet', 'Итого', money(y.sum))}</div></div>` +
        (s.role
          ? act('book', 'Записаться снова', 'primary')
          : archive(y) + act('person' + i, 'Карточка клиента', 'primary')),
    );
  }
  function journal() {
    const active = ordered();
    const groups = [
      active.filter((x) => x.d >= 0),
      active.filter((x) => x.d < 0).reverse(),
      [...s.history].sort((a, b) => b.visitDay - a.visitDay || b.t.localeCompare(a.t)),
    ];
    const done = journalTab === 2,
      rows = groups[journalTab];
    let lastDay,
      list = '';
    for (const x of rows) {
      const day = done ? x.visitDay : x.d;
      if (lastDay !== day) {
        const label =
          day === 0
            ? 'Сегодня'
            : day === 1
              ? 'Завтра'
              : dateOf(day).toLocaleDateString('ru-RU', { weekday: 'short' });
        list += `<h3 class="journal-date">${label} · ${dateLabel(day)}${dateOf(day).getFullYear() !== year ? ' ' + dateOf(day).getFullYear() : ''}</h3>`;
        lastDay = day;
      }
      const state = done ? 'Оплачено' : statusOf(x);
      list += b(
        done ? 'receipt' + s.history.indexOf(x) : 'visit' + id(x),
        `<span class="journal-time">${x.t}${done ? '' : '<small>до ' + clock(end(x)) + '</small>'}</span>
        <span class="grow">${people[x.person][0]}<small>${done ? esc(x.label) : svcLabel(x)}</small><span class="status ${!done && x.pending ? 'amber' : 'free'}">${state}</span></span>
        <span class="journal-cost">${s.hidden ? '•••• ₽' : done ? money(x.sum) : costOf(x)}</span>${arrow}`,
        'line journal-row',
      );
    }
    return (
      head('Журнал', back('home')) +
      `<div class="surface stack journal-header">${wave}${ornament()}<span class="eyebrow">ЗАПИСИ · ${dateLabel(0)}</span>
      <h2>Сегодня · ${visits(0).length} ${per(visits(0).length, 'визит', 'визита', 'визитов')}</h2><div class="row">${b('new', I('plus', 15) + ' Новая запись', 'badge')}${b('calendar', I('calendar-days', 15) + ' График', 'badge')}</div></div>` +
      segments('journalTab', ['Ближайшие', 'Прошлые', 'В кассе'], journalTab) +
      (journalTab === 1 && rows.length
        ? '<small>Визиты прошлых дней, которые ещё не внесены в кассу.</small>'
        : '') +
      (list ||
        empty(
          [
            'Записей на сегодня и ближайшие дни пока нет.',
            'Все прошлые визиты закрыты.',
            'Завершённых визитов пока нет.',
          ][journalTab],
        ))
    );
  }
  function home() {
    const list = visits(0),
      x = ordered().find(upcoming),
      n = week.reduce((sum, _, d) => sum + free(d).length, 0);
    const nextLabel = !x
      ? 'Сегодня'
      : x.d > 0
        ? x.d === 1
          ? 'Завтра'
          : dateLabel(x.d)
        : mins(x.t) === nowMinutes()
          ? 'Сейчас'
          : 'Через ' + untilText(x);
    return `<div class="between">${b('profile', brand() + '<span><h2>' + (nowMinutes() < 360 ? 'Доброй ночи!' : nowMinutes() < 720 ? 'Доброе утро!' : nowMinutes() < 1080 ? 'Добрый день!' : 'Добрый вечер!') + '</h2><small>' + esc(s.name) + ' · ' + datesFull[0] + '</small></span>', 'row')}${iconBtn('alerts', 'bell-dot', 'Уведомления')}</div>
 <div class="tilegrid">
 ${b(x ? 'visit' + id(x) : 'calendar', `${wave}${ornament()}<span class="eyebrow">${nextLabel}</span><div class="stack" style="gap:5px">${x ? `<span class="time">${x.t}</span><h3>${people[x.person][0]}</h3><small>${service(x.svc)}</small>` : '<h2>Записей пока нет</h2>'}</div><span class="badge">${x ? 'Открыть запись' : 'Открыть график'} ${I('arrow-up-right', 15)}</span>`, 'surface hero')}
 <div>${b('date0', `<small>Сегодня</small><span class="row"><strong class="metric">${list.length}</strong>${per(list.length, 'запись', 'записи', 'записей')}</span><small class="amber">${list.filter((y) => y.pending).length ? 'Ждут ответа' : 'Все учтены'}</small>`, 'panel')}
 ${b('new', I('plus', 23) + '<h3>Новая<br>запись</h3>', 'panel bright')}</div></div>
 ${row('journal', 'Журнал записей', 'Предстоящие и прошедшие визиты', I('book-open'))}
 ${todayPanel()}
 <div class="stack panel"><div class="between"><div><h2>Свободные окошки</h2><small>На ближайшие 7 дней</small></div><span class="metric">${n}</span></div>
 ${calendar(true)}
 <div class="pair">${act('date0', 'График', 'bright')}${act('poster', I('image', 17) + ' Карточка')}</div></div>
 <div class="stack"><h2>Работа</h2><div class="trio work">${[
   ['cash', 'wallet', 'Касса', s.hidden ? '••••' : money(total(payments().filter((y) => y.d > -30)))],
   ['services', 'tag', 'Услуги', s.order.length],
   ['deposits', 'credit-card', 'Предоплаты', requestList().length],
 ]
   .map(([a, i, l, n], j) =>
     b(
       a,
       `<span class="row">${I(i, 20)}<h2 class="${a === 'cash' ? 'amount' : ''}">${n}</h2></span>${l}`,
       j ? (j === 2 ? 'panel paymenttile' : 'panel') : 'surface',
     ),
   )
   .join(
     '',
   )}</div></div>${row('broadcast', 'Рассылка клиентам', 'Личные сообщения в Telegram', I('megaphone'))}${row('loyalty', 'Лояльность', pendingRewards().length + ' на проверке', I('gift'))}${row('channel', 'Канал Telegram', s.post ? 'Управлять публикацией' : 'Подготовить публикацию', I('send'))}${row('settings', 'Внешний вид', skins[s.skin][0], I('palette'))}`;
  }
  function monthGrid(m, chosen, kind) {
    const first = new Date(year, month - 1 + m, 1, 12),
      offset = (first.getDay() + 6) % 7;
    const span = new Date(year, month + m, 0).getDate(),
      begin = Math.round((first - dateOf(0)) / 86400000);
    const label = first.toLocaleDateString('ru-RU', { month: 'long' }),
      title = label[0].toUpperCase() + label.slice(1) + ' ' + first.getFullYear();
    const buttons = Array.from({ length: span }, (_, i) => {
      const d = begin + i,
        available = dates[d] ? free(d, kind === 'choose' ? s.sel : shortest()).length : 0;
      const selected = chosen === d,
        has = kind === 'date' && visits(d).length;
      const blocked = !dates[d] || (kind !== 'date' && !available);
      return b(
        kind + d,
        i + 1 + (available ? `<small>${available}</small>` : ''),
        'day ' + (selected ? 'active ' : '') + (has ? 'hasvisit ' : '') + (available ? 'available' : ''),
        `aria-pressed="${selected}" aria-label="${i + 1} · доступно ${available}" ${blocked ? 'disabled' : ''}`,
      );
    }).join('');
    return `<div class="stack months panel"><div class="between"><h3 style="padding-left:6px">${title}</h3><div class="row">${b('prevmonth', I('chevron-left'), 'round', 'aria-label="Предыдущий месяц" ' + (!m ? 'disabled' : ''))}${b('nextmonth', arrow, 'round', 'aria-label="Следующий месяц" ' + (m === 12 ? 'disabled' : ''))}</div></div><div class="monthgrid">${['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map((t) => '<small>' + t + '</small>').join('')}${'<span></span>'.repeat(offset)}${buttons}</div><div class="legend"><span><i></i> Свободные окна</span>${kind === 'date' ? '<span><i style="background:#f8ac3f;height:3px"></i> Есть записи</span>' : ''}<span><i style="background:white"></i> Выбрано</span></div></div>`;
  }
  const slotLine = (x) => {
    const conflict = !busy(x) && overlaps(x, minLen());
    const label = busy(x)
      ? people[x.person][0]
      : x.closed
        ? 'Закрыто'
        : conflict
          ? 'Пересечение'
          : !fits(x, shortest())
            ? 'Мало времени'
            : 'Свободно' + (x.hot ? ' · ' + hotLabel(x.hot) : '');
    const desc = busy(x)
      ? x.pending
        ? statusOf(x)
        : svcLabel(x) + ' · до ' + clock(end(x))
      : x.closed
        ? 'Открыть снова'
        : conflict
          ? (conflict.pause ? 'Перерыв в ' : 'Визит в ') + conflict.t
          : !fits(x, shortest())
            ? 'До конца дня мало времени'
            : 'Закрыть окно';
    if (x.done) return row('cash', 'Завершено', 'Посмотреть оплату в кассе', `<h3>${x.t}</h3>`);
    return row(
      (busy(x) ? 'visit' : 'slot') + id(x),
      `<span class="${busy(x) ? (x.pending ? 'amber' : '') : x.closed || !fits(x, shortest()) ? 'soft' : 'free'}">${label}</span>`,
      desc,
      `<h3 style="min-width:55px">${x.t}</h3>`,
      I(busy(x) ? 'chevron-right' : x.closed ? 'rotate-ccw' : 'minus-circle', 19),
    );
  };
  function possible(m) {
    return (
      (s.day || m > nowMinutes()) && m + minLen() <= 1440 && !overlaps({ d: s.day, t: clock(m) }, minLen())
    );
  }
  function grid() {
    const day = daySlots(s.day),
      timelist = new Set(day.map((x) => mins(x.t)));
    for (let t = s.night ? 0 : 360; t < 1440; t += s.step) timelist.add(t);
    const parts = [
      [360, 720, 'Утро', 'sunrise'],
      [720, 1080, 'День', 'sun'],
      [1080, 1440, 'Вечер', 'moon'],
    ];
    if (s.night || day.some((x) => mins(x.t) < 360)) parts.push([0, 360, 'Ночь', 'moon-star']);
    return `<div class="caltools"><div class="toolrow">${compact('rangeopen', 'Диапазон', 'quiet')}${[
      [9, 18],
      [10, 19],
      [10, 20],
      [12, 21],
    ]
      .map(([a, h]) => compact('preset' + (a * 100 + h), a + '–' + h))
      .join('')}</div>
 <div class="between"><small>Шаг сетки, мин</small></div>
 <div class="minutes">${[5, 10, 15, 20, 30, 45, 60].map((k) => b('step' + k, k, 'action', 'aria-pressed="' + (s.step === k) + '"')).join('')}</div>
 <div class="legend"><span><i style="background:white"></i> Открыто</span><span><i style="background:#f8ac3f"></i> Визит</span><span>Зачёркнуто · недоступно</span></div>
 ${parts
   .map(
     ([a, z, l, icon], i) =>
       `<div class="between"><h3 class="row">${I(icon, 18)}${l}</h3>${compact('group' + i, 'Выбрать все', 'bare')}</div><div class="gridtimes">${[
         ...timelist,
       ]
         .sort((a, b) => a - b)
         .filter((t) => t >= a && t < z)
         .map((t) => {
           const x = day.find((y) => y.t === clock(t)),
             active = x && busy(x),
             can = possible(t),
             open = x && fits(x, shortest());
           return b(
             active ? 'visit' + id(x) : 'toggle' + t,
             clock(t) + (open ? mark(x) : ''),
             active ? 'locked' : !can ? 'blocked' : x?.closed ? 'break' : '',
             `${open ? hotStyle(x) + ' data-hotid=""'.replace('""', '"' + id(x) + '"') : ''} aria-pressed="${!!open}" ${can || active ? '' : 'disabled'}`,
           );
         })
         .join('')}</div>`,
   )
   .join('')}${compact('night', s.night ? 'Скрыть ночь' : 'Показать ночь · 00–06')}</div>`;
  }
  function schedule() {
    const day = daySlots(s.day);
    return (
      head('График', act('poster', I('image', 17) + ' Карточка')) +
      (!s.order.length
        ? row('services', 'Добавьте услугу', 'Укажите длительность для расчёта свободного времени', I('tag'))
        : '') +
      (ordered().some((y) => y.d < 0)
        ? act('past', 'Незавершённые визиты · ' + ordered().filter((y) => y.d < 0).length)
        : '') +
      segments('calMode', ['План дня', 'Свободные окна'], s.calMode) +
      (s.calMode
        ? monthGrid(s.m, s.day, 'date')
        : `<div class="between"><h3>${datesFull[s.day]}</h3>${compact('openmonth', I('calendar-days', 15) + ' Календарь')}</div>${calendar()}`) +
      `<div class="between"><div><h3>${dates[s.day]}, ${datesFull[s.day]}</h3><small>${visits(s.day).length} ${per(visits(s.day).length, 'запись', 'записи', 'записей')} · свободно ${free(s.day).length}</small></div>${act('add', I('plus', 16) + ' Своё время', 'primary')}</div>
 ${timeTools()}${hotList()}${s.calMode ? grid() : timeline(day)}`
    );
  }
  function setTime(t, onlyAdd = false) {
    const x = daySlots(s.day).find((x) => x.t === clock(t));
    if (!possible(t)) return 0;
    if (!x) s.slots.push({ d: s.day, t: clock(t) });
    else if (onlyAdd && !x.closed) return 0;
    else x.closed = !x.closed;
    return 1;
  }
  function rangeOpen(from = '09:00', to = '18:00') {
    sheet(
      'Открыть диапазон',
      `<p>${datesFull[s.day]} · время по Москве</p><div class="pair">${field('Первый старт', 'begin', from, 5, 'time')}${field('Последний старт', 'end', to, 5, 'time')}</div><label>Интервал между стартами, мин<select id="ns-step">${[5, 10, 15, 20, 30, 45, 60, 90, 120, 150, 180].map((v) => `<option ${s.step === v ? 'selected' : ''}>${v}</option>`).join('')}</select></label><small>Существующие записи и вручную закрытые окна останутся без изменений.</small>${act('applyrange', 'Добавить окошки', 'primary')}`,
    );
  }
  let pickMonth = 0,
    pickKind = '';
  function picker(kind, month) {
    pickMonth = month;
    pickKind = kind;
    sheet('Выберите дату', monthGrid(month, kind === 'startday' ? s.start : s.day, kind));
  }
  function cash() {
    const list = payments().filter((x) => x.d > -[1, 7, 30, Infinity][s.cashperiod]),
      next = ordered().find(upcoming);
    const out = s.expenses.filter((y) => y.d > -ranges[s.cashperiod]);
    return (
      head('Касса', back('home')) +
      segments('cashperiod', ['Сегодня', '7 дней', '30 дней', 'Всё время'], s.cashperiod) +
      stats(list, out) +
      (s.ledger === 1
        ? expenses(out)
        : s.ledger === 2
          ? byService(list)
          : `

 ${next ? row('visit' + id(next), 'Ближайшая запись', people[next.person][0] + ' · ' + dateLabel(next.d) + ', ' + next.t, I('calendar-clock')) : ''}
 <h2>Оплаты</h2>${list.map((x) => b('person' + x.person, `${avatar(x.person)}<div class="grow">${people[x.person][0]}<small>${esc(x.label)}</small><small>${dateLabel(x.d)} · ${x.t}${x.advance ? ' · аванс ' + money(x.advance) + ' + ' + money(x.sum - x.advance) : ''}</small></div><strong class="free">${money(x.sum)}</strong>`, 'cashrow')).join('') || empty('За этот период оплат пока нет. Завершите визит, чтобы добавить оплату.')}`)
    );
  }
  const avatar = (i) => `<span class="round blue">${people[i][1]}</span>`;
  const personRow = (p, i, a) => {
    const h = history(i),
      x = ordered().find((x) => x.person === i && upcoming(x));
    return row(
      a + i,
      p[0] + ' · ' + tags[s.tags[i]],
      h.length +
        ' ' +
        per(h.length, 'визит', 'визита', 'визитов') +
        ' · ' +
        (x ? 'запись ' + dateLabel(x.d) : h.length ? dateLabel(h[0].d) : 'ещё не было'),
      avatar(i),
    );
  };
  const personList = (a = 'person') =>
    people
      .slice(0, raw.clients.length)
      .map((p, i) => (a !== 'person' || filtered(p, i) ? personRow(p, i, a) : ''))
      .join('');
  function clients() {
    return (
      head('Клиенты', act('new', I('plus', 17) + ' Запись', 'primary')) +
      `<input id="ns-search" aria-label="Поиск клиентов" placeholder="Имя, ник или цифры телефона"><div class="row wraps">${['Все', 'Новые', 'VIP', 'Постоянные', 'Под наблюдением', 'Ограничены', 'Отмены'].map((l, i) => compact('filter' + i, l, i === s.filter ? 'primary' : '')).join('')}</div><div id="ns-list" class="stack">${personList() || empty('Клиентов с таким статусом пока нет.')}</div>`
    );
  }
  const reduced = () => !s.motion || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const animatePart = (node, frames, duration, easing = 'cubic-bezier(.19,.85,.25,1)') => {
    if (node && !reduced()) node.animate(frames, { duration, easing });
  };
  const bookingURL = 'https://t.me/nailspace_formbot';
  const etching = `<svg class="etch" viewBox="0 0 400 240" fill="none" preserveAspectRatio="none" aria-hidden="true">${Array.from({ length: 15 }, (_, j) => `<path d="M-25 ${j * 22 - 52} Q 60 ${j * 19 + 5} 150 ${j * 20 - 33} T 282 ${j * 19 - 35} T 440 ${j * 19 - 60}" stroke="#cdd4f8" stroke-opacity="${0.34 + Math.sin(j * 0.52) * 0.19}" stroke-width=".92"/>`).join('')}</svg>`;
  function businessCard() {
    return `<div class="pass cursor-interaction" aria-label="Визитка NailSpace">
 <div class="pass-tilt"><div class="pass-inner">
 <div class="pass-face pass-front" aria-hidden="false">${etching}${ornament()}
 <div class="between"><span class="eyebrow">NAILSPACE</span>${I('sparkles', 18)}</div>
 <div class="namebox">${brand()}<div class="grow"><h1>${esc(s.name)}</h1><small>${esc(s.nick)} · ${esc(s.city)}</small></div></div>
 <div class="between">${b('reviews', rating(), 'badge')}${b('flip', I('qr-code', 17) + ' QR-код', 'pass-toggle', 'aria-label="Показать QR-код для записи"')}</div>
 </div>
 <div class="pass-face pass-back" aria-hidden="true" inert>${etching}
 ${b('bigqr', qrMark, 'qr-big', 'aria-label="Увеличить QR-код"')}
 <div class="qr-label"><h3>Запись в NailSpace</h3><small>Наведите камеру, чтобы открыть бота</small>
 ${act('copylink', I('copy', 14) + ' Ссылка', 'primary')}
 <div class="row">${act('asclient', 'Открыть')}${b('flip', I('rotate-ccw', 16), 'action qr-close', 'aria-label="Вернуть визитку"')}</div>
 </div></div>
 </div></div></div>
 <div class="pass-caption"><small>${I('move-horizontal', 15)} Проведите по визитке</small><span><i class="lit"></i><i></i></span></div>`;
  }
  function bindPass() {
    const el = $('.pass');
    if (!el) return;
    const tilt = el.querySelector('.pass-tilt'),
      inner = el.querySelector('.pass-inner'),
      faces = el.querySelectorAll('.pass-face'),
      dots = root.querySelectorAll('.pass-caption span i');
    let gesture = null,
      turned = false,
      angle = 0,
      prevent = false,
      raf = 0,
      flipTimer;
    const setAngle = (v) => inner.style.setProperty('--turn', v + 'deg');
    const reset = () => {
      cancelAnimationFrame(raf);
      tilt.classList.remove('moving');
      tilt.style.transform = 'rotateX(0) rotateY(0)';
      el.style.setProperty('--shine', '0');
    };
    function flip(dir) {
      const focus = el.contains(document.activeElement) && document.activeElement.matches(':focus-visible');
      clearTimeout(flipTimer);
      reset();
      inner.classList.remove('dragging');
      turned = !turned;
      angle += dir * 180;
      setAngle(angle);
      faces.forEach((face, i) => {
        const hidden = Boolean(i) !== turned;
        face.inert = hidden;
        face.setAttribute('aria-hidden', String(hidden));
        dots[i].classList.toggle('lit', !hidden);
      });
      if (focus) faces[Number(turned)].querySelector('[data-go="flip"]').focus({ preventScroll: true });
      flipTimer = setTimeout(() => {
        if (!gesture) reset();
      }, 570);
    }
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !e.isPrimary) return;
      prevent = false;

      gesture = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        start: performance.now(),
        drag: false,
        tap: !e.target.closest('button:not([data-go=flip])'),
      };
    });
    el.addEventListener('pointermove', (e) => {
      if (!e.isPrimary) return;
      const r = el.getBoundingClientRect();
      if (gesture && e.pointerId === gesture.id) {
        const dx = e.clientX - gesture.x,
          dy = e.clientY - gesture.y;
        if (!gesture.drag && Math.abs(dy) > 9 && Math.abs(dy) > Math.abs(dx)) {
          gesture = null;
          prevent = true;
          reset();
          return;
        }
        if (!gesture.drag && Math.abs(dx) > 7 && Math.abs(dx) > Math.abs(dy) * 1.15) {
          gesture.drag = true;
          prevent = true;
          reset();
          el.setPointerCapture(e.pointerId);
          inner.classList.add('dragging');
        }
        if (gesture.drag) {
          if (!reduced()) setAngle(angle + Math.max(-1, Math.min(1, dx / r.width)) * 142);
          return;
        }
      }
      if (reduced() || (e.pointerType !== 'mouse' && !gesture)) return;
      const x = (e.clientX - r.left) / r.width,
        y = (e.clientY - r.top) / r.height;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        tilt.classList.add('moving');
        tilt.style.transform = 'rotateX(' + (0.5 - y) * 10 + 'deg) rotateY(' + (x - 0.5) * 12 + 'deg)';
        el.style.setProperty('--glx', 100 * x + '%');
        el.style.setProperty('--gly', 100 * y + '%');
        el.style.setProperty('--shine', turned ? '.4' : '1');
      });
    });
    function release(e) {
      if (!gesture || gesture.id !== e.pointerId) return;
      const dx = e.clientX - gesture.x,
        dt = performance.now() - gesture.start,
        dragged = gesture.drag;
      const tap =
        gesture.tap &&
        e.type === 'pointerup' &&
        e.pointerType === 'touch' &&
        !dragged &&
        Math.abs(dx) < 9 &&
        Math.abs(e.clientY - gesture.y) < 9;
      gesture = null;
      if (tap) {
        prevent = true;
        flip(turned ? 1 : -1);
        return;
      }
      if (dragged) {
        inner.classList.remove('dragging');
        if (
          e.type === 'pointerup' &&
          (Math.abs(dx) > el.clientWidth * 0.19 || (Math.abs(dx) > 23 && dt < 255))
        )
          flip(dx > 0 ? 1 : -1);
        else setAngle(angle);
      }
      if (e.pointerType !== 'mouse' || dragged || e.type === 'pointercancel') reset();
    }
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
    el.addEventListener('lostpointercapture', (e) => {
      if (e.target === el) release(e);
    });
    el.addEventListener('pointerleave', () => {
      if (!gesture?.drag) {
        gesture = null;
        reset();
      }
    });
    el.addEventListener('click', (e) => {
      if (prevent && e.detail) {
        prevent = false;
        e.stopPropagation();
        return;
      }
      const target = e.target.closest('button');
      if (target && target.dataset.go !== 'flip') return;
      e.stopPropagation();
      flip(turned ? 1 : -1);
    });
  }
  function showCode() {
    sheet(
      'QR-код для записи',
      `<div class="qr-full">${qrMark}</div><div class="bot-url">${bookingURL}</div>${act('copylink', I('copy', 16) + ' Скопировать ссылку', 'primary')}${act('asclient', 'Посмотреть как клиент')}`,
    );
  }
  function copyBooking(url = bookingURL) {
    const old = document.activeElement,
      field = document.createElement('input');
    field.value = url;
    field.readOnly = true;
    field.style.cssText = 'position:absolute;left:0;top:0;width:1px;opacity:0';
    app.appendChild(field);
    field.focus({ preventScroll: true });
    field.select();
    let copied = false;
    try {
      copied = document.execCommand('copy');
    } catch {}
    field.remove();
    old?.focus({ preventScroll: true });
    if (copied) {
      if (layer.firstChild) layer.querySelector('.bot-url').textContent = 'Ссылка скопирована';
      else note('Ссылка на бота скопирована');
      return;
    }
    if (!layer.firstChild) showCode();
    const link = layer.querySelector('.bot-url'),
      r = document.createRange(),
      selection = window.getSelection();
    if (link) {
      r.selectNodeContents(link);
      selection.removeAllRanges();
      selection.addRange(r);
    }
  }
  const totalBar = $('#ns-total');
  function renderTotal(update = false) {
    const show = s.page === 'book' && s.chosen && s.order.includes(s.sel);
    const visible = totalBar.classList.contains('ready');
    totalBar.getAnimations?.().forEach((animation) => animation.cancel());
    body.classList.toggle('has-total', !!show);
    if (!show && visible && update && !reduced()) {
      totalBar.inert = true;
      const leave = totalBar.animate(
        [
          { opacity: 1, transform: 'none' },
          { opacity: 0, transform: 'translateY(12px)' },
        ],
        { duration: 155, easing: 'ease-in' },
      );
      leave.onfinish = () => {
        if (!s.chosen && totalBar.inert) {
          totalBar.classList.remove('ready');
          totalBar.replaceChildren();
        }
      };
      return;
    }
    totalBar.inert = false;
    totalBar.classList.toggle('ready', !!show);
    totalBar.innerHTML = show
      ? `<div class="totalcopy" aria-live="polite"><small>ИТОГО · ${duration(s.sel)}</small><strong>${price(s.sel)}</strong></div>${act('continuebook', 'Продолжить ' + I('arrow-right', 16), 'primary')}`
      : '';
    if (show && update) {
      animatePart(
        visible ? totalBar.firstChild : totalBar,
        [
          { opacity: 0.15, transform: 'translateY(' + (visible ? 6 : 20) + 'px)' },
          { opacity: 1, transform: 'none' },
        ],
        visible ? 165 : 240,
      );
    }
  }
  function selectService(i, toggle = false) {
    if (!s.order.includes(i)) return;
    const on = !(toggle && s.chosen && s.sel === i);
    if (!on || i !== s.sel) delete s.target;
    s.sel = i;
    s.chosen = on;
    for (const btn of body.querySelectorAll('.price-line')) {
      const pressed = on && btn.dataset.go === 'selectsvc' + i;
      if (btn.getAttribute('aria-pressed') === String(pressed)) continue;
      btn.setAttribute('aria-pressed', String(pressed));
      if (pressed)
        animatePart(
          btn.querySelector('.pick'),
          [{ scale: '.93' }, { scale: '1.035', offset: 0.65 }, { scale: '1' }],
          260,
        );
    }
    const count = body.querySelector('.menu-count');
    if (count) count.textContent = menuCount();
    renderTotal(true);
    icons();
    revealSelectedService();
  }
  function revealSelectedService() {
    const active = body.querySelector('.price-line[aria-pressed=true]');
    if (active) {
      const row = active.getBoundingClientRect();
      const bounds = body.getBoundingClientRect();
      const diff =
        row.bottom - Math.min(bounds.bottom, app.getBoundingClientRect().top + totalBar.offsetTop) + 12;
      const top = row.top - bounds.top - 12;
      if (diff > 0 || top < 0)
        body.scrollBy({
          top: top < 0 ? top : Math.min(diff, top),
          behavior: reduced() ? 'instant' : 'smooth',
        });
    }
  }
  function renderMenu(tabs, page) {
    const index = Math.max(
      0,
      tabs.findIndex((a) => a[0] === page),
    );
    const fresh =
      nav.dataset.kind !== String(s.role) ||
      nav.dataset.avatar !== String(s.cover) ||
      nav.dataset.season !== String(s.season);
    const old = Number(nav.style.getPropertyValue('--i'));
    if (fresh) {
      nav.dataset.kind = s.role;
      nav.dataset.avatar = s.cover;
      nav.dataset.season = String(s.season);
      nav.style.setProperty('--n', tabs.length);
      nav.innerHTML =
        seasonalBadge(s.season) +
        '<span class="pill" aria-hidden="true"></span>' +
        tabs
          .map(([a, i, l]) =>
            b(
              a,
              `<span class="navsymbol">${a === 'profile' ? brand() : I(i, 22)}</span><span class="navname">${l}</span>`,
              '',
              'aria-label="' + l + '"',
            ),
          )
          .join('');
    }
    nav.style.setProperty('--i', index);
    const buttons = nav.querySelectorAll('button');
    buttons.forEach((btn, i) => {
      if (index === i) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });
    if (!fresh && old !== index) {
      const direction = Math.sign(index - old);
      const pill = nav.querySelector('.pill'),
        symbol = buttons[index].querySelector('.navsymbol');
      pill
        .getAnimations()
        .filter((a) => a instanceof CSSAnimation || a.id === 'squish')
        .forEach((a) => a.cancel());
      if (!reduced())
        pill.animate(
          [
            { transform: 'scale(1)' },
            { transform: 'scale(1.09,.92)', offset: 0.38 },
            { transform: 'scale(.98,1.04)', offset: 0.8 },
            { transform: 'scale(1)' },
          ],
          { duration: 335, id: 'squish' },
        );
      animatePart(
        symbol,
        [
          { rotate: -direction * 11 + 'deg', scale: '.88' },
          { rotate: direction * 6 + 'deg', scale: '1.14', offset: 0.6 },
          { rotate: '0deg', scale: '1' },
        ],
        355,
      );
    }
  }

  function profile() {
    return (
      head('Профиль', iconBtn('editor', 'pencil', 'Изменить профиль')) +
      businessCard() +
      sub('Портфолио', compact('portfolio', 'Управлять', 'bare')) +
      '<div class="works">' +
      s.gallery.map((i) => workTile(i, true)).join('') +
      '</div>' +
      `<div class="pair">${act('services', I('tag', 17) + ' Услуги')}${act('reviews', I('star', 17) + ' Отзывы')}</div>` +
      row('deposits', 'Предоплаты', 'Сумма и реквизиты · ' + money(s.amount), I('credit-card')) +
      row('settings', 'Внешний вид', skins[s.skin][0] + ' · анимации', I('palette')) +
      row('alerts', 'Уведомления', 'Чат Telegram и напоминания', I('bell')) +
      row('loyalty', 'Лояльность', 'Приглашения и карта визитов', I('gift')) +
      act('asclient', 'Посмотреть как клиент', 'primary')
    );
  }
  function editor() {
    return (
      head('Редактирование', back('profile')) +
      `<div class="stack panel">${field('Имя или студия', 'name', s.name, 32)}<div class="pair">${field('Telegram', 'nick', s.nick, 32)}${field('Город', 'city', s.city, 30)}</div><label>Описание<textarea id="ns-about" maxlength="2000" rows="4">${esc(s.about)}</textarea></label><small id="ns-count">${s.about.length} / 2000 · Видно клиентам</small><label>Аватар<select id="ns-cover"><option value="-1">Логотип NailSpace</option>${s.gallery.map((i, j) => `<option value="${i}" ${s.cover === i ? 'selected' : ''}>Фото ${j + 1} из портфолио</option>`).join('')}</select></label><p role="alert"></p>${act('saveprofile', 'Сохранить профиль', 'primary')}</div>${row('services', 'Услуги и цены', 'Порядок, стоимость и длительность', I('tag'))}${row('portfolio', 'Портфолио', s.gallery.length + ' фото', I('image'))}`
    );
  }
  function portfolio() {
    return (
      head('Портфолио', back('profile')) +
      `<div class="pair work-grid">${s.gallery.map((i) => `<div class="portfolio">${workTile(i, true)}${iconBtn('drop' + i, 'x', 'Убрать фото')}</div>`).join('')}</div>
 <label>Услуга для новых работ<select id="ns-photo-category"><option value="-1">Только фото</option>${s.order.map((j) => '<option value="' + j + '">' + service(j) + ' · ' + price(j) + '</option>').join('')}</select></label>
 <label>Добавить фото · JPG, PNG или WebP до 10 МБ<input type="file" id="ns-upload" accept="image/jpeg,image/png,image/webp" multiple></label><small>Выбранная услуга применится ко всем загружаемым фото. Для изменения нажмите на работу.</small>
 ${
   [...publicPics].some((i) => !s.gallery.includes(i))
     ? sub('Ещё работы', compact('restoregallery', 'Добавить все')) +
       strip(
         [...publicPics].filter((i) => !s.gallery.includes(i)),
         'bring',
       )
     : ''
 }${act('poster', 'Собрать карточку с фото', 'primary')}`
    );
  }
  function servicesPage() {
    return (
      head('Услуги', back('profile')) +
      `<div class="stack compact">${s.order.map((i, j) => `<div class="svcOrder">${row('editservice' + i, service(i), price(i) + ' · ' + duration(i), '', I('pencil', 16))}${b('up' + i, I('chevron-up', 18), 'round', 'aria-label="Выше" ' + (j ? '' : 'disabled'))}${b('down' + i, I('chevron-down', 18), 'round', 'aria-label="Ниже" ' + (j === s.order.length - 1 ? 'disabled' : ''))}</div>`).join('')}</div>${act('editservice' + s.services.length, I('plus', 17) + ' Добавить услугу', 'primary')}${s.services
        .slice(0, serviceIds.length)
        .map((v, i) =>
          s.order.includes(i) ? '' : row('unhide' + i, service(i), 'Скрыто · вернуть в прайс', I('eye-off')),
        )
        .join('')}`
    );
  }
  function editService(i) {
    const [name, low, len, high] = s.services[i] || ['', 600, 120, 600];
    sheet(
      name ? 'Изменить услугу' : 'Новая услуга',
      field('Название', 'svc', name, 52) +
        `<div class="pair">${field('Цена от, ₽', 'low', low, 8, 'number')}${field('Цена до, ₽', 'high', high, 8, 'number')}</div>${field('Длительность, мин', 'len', len, 3, 'number')}${act('savesvc' + i, 'Сохранить', 'primary')}${name ? act('hidesvc' + i, 'Убрать из прайса', 'danger') : ''}`,
    );
  }
  const bankNames = ['Сбер', 'Альфа-Банк', 'Т-Банк'];
  function bankIcon(i) {
    return `<svg class="bankicon" viewBox="0 0 40 40" aria-hidden="true">${
      [
        '<rect width="40" height="40" rx="11" fill="#16ae54"/><circle cx="20" cy="20" r="13.5" stroke="white" fill="none" stroke-width="3.7" stroke-dasharray="75 11" transform="rotate(-13 20 20)"/><path fill="white" d="M12 15.4 20 20 34 9.2 35.5 11.6 20 25.3 12 20.2Z"/>',
        '<rect width="40" height="40" fill="#f43126"/><path fill="white" fill-rule="evenodd" d="M10 26 17 9Q18.6 5 22.8 8L30 26H25.4L24 22H16L14.6 26ZM17.2 18.5H22.8L20 11ZM10 29H30V33H10Z"/>',
        '<rect width="40" height="40" fill="#ffdd2d"/><path fill="#131313" d="M8 9h24v7.5h-2.8c0-2-1.6-2.8-4.1-2.8h-2V30h-6.2V13.7h-2c-2.5 0-4.1.8-4.1 2.8H8Z"/>',
      ][i]
    }</svg>`;
  }

  const checkedDot =
    '<span class="checked-dot" aria-hidden="true"><svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M2.2 6.1 4.8 8.6 9.8 3.4" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"/></svg></span>';
  const bankRow = (a, i, options) =>
    `<div class="banklist">${options.map((j) => b(a + j, bankIcon(j) + bankNames[j] + (i === j ? checkedDot : ''), '', `aria-pressed="${i === j}"`)).join('')}</div>`;
  const steps = (n) =>
    `<div class="steps">${['Услуга', 'Время', 'Пожелания', 'Предоплата'].map((l, i) => `<span class="${i <= n ? 'on' : ''}" ${i === n ? 'aria-current="step"' : ''}>${l}</span>`).join('')}</div>`;
  const stage = (title, prev, n) => `<div class="flowhead">${back(prev)}<h1>${title}</h1></div>${steps(n)}`;
  const wishes = new Map();
  let draft = [],
    words = '',
    bankDraft = null,
    editBank = 0,
    depositBack = 'home';
  const requestList = () => ordered().filter((x) => x.deposit?.status === 'review');
  let transferId = null;
  const reserved = () => {
    const held = ordered().filter((x) => x.person === owner && x.deposit?.status === 'hold');
    return s.page === 'transfer' && transferId ? held.find((x) => x.appointment === transferId) : held[0];
  };
  const paidValue = (x) => (x.deposit?.status === 'accepted' ? x.deposit.amount : 0);
  const statusOf = (x) =>
    ({ hold: 'Ожидает перевода', review: 'Предоплата на проверке', accepted: 'Запись подтверждена' })[
      x.deposit?.status
    ] || (x.pending ? 'Ждёт подтверждения' : 'Подтверждена');
  const svcLabel = (x) => (x.deposit ? esc(x.deposit.label) : service(x.svc));
  const costOf = (x) => (x.deposit ? esc(x.deposit.price) : x.quote?.price || price(x.svc));
  const clientPhotos = (list, edit = false) =>
    list.length
      ? `<div class="client-pics">${list.map((i, k) => `<div class="portfolio">${edit ? img(i) : b('zoom' + i, img(i), '')}${edit ? iconBtn('erasepic' + k, 'x', 'Убрать фото') : ''}</div>`).join('')}</div>`
      : '';
  function menuCount() {
    const n = s.order.length;
    return n + ' ' + per(n, 'услуга', 'услуги', 'услуг') + (s.chosen ? ' · выбрано 1' : '');
  }
  function serviceRow(i) {
    const sample = s.gallery.find((n) => matchSvc(n) === i);
    const thumb = sample == null ? '' : `<span class="svc-thumb">${img(sample)}</span>`;
    const label = `${thumb}<span class="svc-info"><span class="name">${service(i)}</span><span class="svc-detail"><small>${duration(i)}</small><span class="pick"><svg viewBox="0 0 16 16" aria-hidden="true"><path class="plus-path" d="M3 8h10M8 3v10"/><path class="check-path" pathLength="1" d="m2 8 4 4 8-9"/></svg>${price(i)}</span></span></span>`;
    return b('selectsvc' + i, label, 'price-line', 'aria-pressed="' + !!(s.chosen && s.sel === i) + '"');
  }
  function clientBook() {
    const mine = reserved() || ordered().find((x) => x.person === owner && upcoming(x));
    return `<div class="stack booking-steps">
 <div class="surface profile booking-brand stack">${wave}${ornament()}<div class="row">${brand()}<div class="grow"><h1>${esc(s.name)}</h1><small>${esc(s.nick)} · ${esc(s.city)}</small></div></div>
 ${s.about ? `<p>${esc(s.about)}</p>` : ''}<div class="between">${b('reviews', rating() + ' ' + arrow, 'badge')}${b('contacts', I('send', 15) + ' Написать', 'action write-master')}</div></div>
 ${s.gallery.length ? `<div class="between"><h3>Работы <small class="work-count">${s.gallery.length}</small></h3>${compact('collection', 'Все и избранное ' + arrow, 'bare')}</div><div class="works">${s.gallery.map((i) => workTile(i)).join('')}</div>` : ''}
 ${mine ? row('visit' + id(mine), dateLabel(mine.d) + ' · ' + mine.t, statusOf(mine), I('calendar-check')) : ''}
 ${s.order.length ? `<div class="menu-panel"><div class="between menu-heading"><div><h2>Маникюр</h2><small class="menu-count" aria-live="polite">${menuCount()}</small></div><small>Шаг 1 из 4</small></div>${s.order.map(serviceRow).join('')}</div>` : empty('Запись временно закрыта. Ваши визиты доступны в разделе «Мои записи».')}
 </div>`;
  }
  function times() {
    const list = free(s.day, s.sel),
      x = s.slots[s.target],
      ok = x && list.includes(x);
    const start = Math.floor(s.day / 7) * 7;
    return (
      stage('Дата и время', 'book', 1) +
      `<div class="surface stack summary">${wave}<h2>${service(s.sel)}</h2><div class="between"><small>${ok ? finalQuote(x).price : price(s.sel)} · ${duration(s.sel)}</small><small>Предоплата ${money(ok ? finalQuote(x).amount : s.amount)}</small></div></div>
 <div class="between">${compact('clientmonth', I('calendar-days', 17) + ' ' + datesFull[s.day], 'quiet')}<div class="row">${b('weekback', I('chevron-left'), 'round', 'aria-label="Предыдущая неделя" ' + (!start ? 'disabled' : ''))}${b('weekforward', arrow, 'round', 'aria-label="Следующая неделя" ' + (start >= 364 ? 'disabled' : ''))}</div></div>
 ${calendar()}<div class="between"><h3>Свободное время</h3><small>Москва · UTC+3</small></div>
 ${
   list.length
     ? `<div class="slots list-starts">${list.map((y) => hotButton(y, 'pick', x === y)).join('')}</div>${ok ? rewardPick(x) + calcLine(x) : ''}
 ${b('detailsstep', ok ? 'Далее · ' + x.t + ' →' : 'Выберите время', 'action primary wide', ok ? '' : 'disabled')}`
     : empty('На этот день свободного времени нет.') + act('findnext', 'Найти ближайшее окно')
 }`
    );
  }
  function check() {
    const x = s.slots[s.target];
    if (!x || !fits(x, s.sel)) return times();
    return (
      stage('Пожелания и фото', 'times', 2) +
      `<div class="surface stack summary">${wave}<h3>${service(s.sel)}</h3><div class="between"><small>${dateLabel(x.d)} · ${x.t} МСК</small><strong>${finalQuote(x).price}</strong></div></div>${finalQuote(x).label ? '<small class="free">' + finalQuote(x).label + ' · учтено в цене</small>' : ''}
 <div class="stack panel"><div class="row">${avatar(owner)}<div><h3>${people[owner][0]}</h3><small>${phone(owner)}</small></div></div>
 <label>Пожелания мастеру<textarea id="ns-comment" rows="3" maxlength="500" placeholder="Например, молочный френч и мягкий квадрат">${esc(words)}</textarea></label>
 ${clientPhotos(draft, true)}
 ${draft.length < 5 ? `<label class="addphoto cursor-interaction">${I('image-plus', 22)} Добавить фото · ${draft.length}/5<input id="ns-wish" type="file" accept="image/png,image/jpeg,image/webp" multiple></label>` : ''}
 <small>По желанию · до 10 МБ на фото. Фото увидит только мастер.</small></div>
 <p class="notice">На предоплату будет 30 минут.</p>
 ${act('reserve', 'К предоплате · ' + money(finalQuote(x).amount), 'primary wide')}`
    );
  }
  function timerText(x) {
    const t = Math.max(0, Math.ceil((x.deposit.until - Date.now()) / 1000));
    return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
  }
  function depositScreen() {
    const x = reserved();
    if (!x) return mine();
    const d = x.deposit,
      i = d.bank,
      bank = d.receiver;
    return (
      stage('Предоплата', 'mine', 3) +
      `<div class="stack surface summary">${wave}<div class="between"><div><h3>${svcLabel(x)}</h3><small>${dateLabel(x.d)} · ${x.t} МСК</small></div><strong class="moneyhead">${money(d.amount)}</strong></div><small>${d.price} · ${x.quote?.label || 'стоимость визита'}</small>
 <div class="between break-line"><small>Бронь действует ещё</small><span class="clock">${I('timer', 17)}<span id="ns-clock">${timerText(x)}</span></span></div></div>
 <div class="recipient">
 <div class="row bank-heading">${bankIcon(i)}<div class="grow"><h2>${bankNames[i]}</h2><small>Перевод по номеру телефона</small></div></div>
 <div class="break-line"><small>Номер телефона</small>
 <div class="clipline"><strong class="number" id="ns-number">${esc(bank.number)}</strong>${b('copynumber', I('copy', 15) + '<span class="copy-label">Копировать</span>', 'action tiny quiet', 'aria-label="Скопировать номер"')}</div></div>
 ${bank.person ? `<div class="break-line"><small>Получатель</small><strong>${esc(bank.person)}</strong></div>` : ''}</div>
 <p class="notice">После перевода нажмите «Я перевела».</p>

 ${act('report', 'Я перевела', 'primary wide')}${act('abandon', 'Отменить и освободить время', 'danger')}`
    );
  }
  function bankSettings() {
    if (!bankDraft) startBankEdit();
    const bank = bankDraft.banks[editBank];
    return (
      head('Реквизиты', back('deposits')) +
      `<p class="soft">Выберите один банк для предоплаты. Клиенты увидят только его реквизиты.</p>
 ${field('Предоплата, ₽', 'amount', bankDraft.amount, 6, 'number')}
 ${bankRow('editbank', editBank, [0, 1, 2])}
 <div class="panel stack settingsfield"><h3>${bankNames[editBank]} · получатель</h3>
 ${field('Номер телефона', 'receiver', bank.number, 24, 'tel')}
 ${field('ФИО получателя', 'person', bank.person, 75)}
 <p role="alert"></p></div><small>Изменения применятся к новым броням. Для теста используйте вымышленные реквизиты.</small>
 ${act('savebanks', 'Сохранить реквизиты', 'primary wide')}`
    );
  }
  function startBankEdit() {
    bankDraft = JSON.parse(JSON.stringify({ banks: s.banks, amount: s.amount }));
    editBank = s.bank;
  }
  function readBank() {
    bankDraft.amount = Number(val('amount'));
    Object.assign(bankDraft.banks[editBank], { number: val('receiver'), person: val('person') });
  }
  function reviewBlock(x) {
    const d = x.deposit,
      bank = d.receiver,
      n = id(x);
    return `<div class="stack pay-review"><div class="review-summary">${bankIcon(d.bank)}<div class="grow"><h3>${bank.name}</h3><small>${esc(bank.number)}</small></div><strong class="free">${money(d.amount)}</strong></div>
 ${bank.person ? `<small>Получатель · ${esc(bank.person)}</small>` : ''}
 ${
   d.status === 'review'
     ? `<p class="notice">Клиент сообщил о переводе. Проверьте поступление в банке.</p>
 ${act('approve' + n, I('check', 18) + ' Подтвердить оплату', 'primary')}${act('decline' + n, 'Отклонить и открыть окно', 'danger')}`
     : `<strong>${statusOf(x)}</strong>`
 }</div>`;
  }
  function depositQueue() {
    const list = ordered().filter((x) => x.deposit),
      review = requestList();
    return (
      head('Предоплаты', back(depositBack)) +
      row('bankedit', 'Реквизиты и сумма', money(s.amount) + ' · ' + bankNames[s.bank], bankIcon(s.bank)) +
      sub('На проверке · ' + review.length) +
      (review
        .map(
          (x) =>
            `<div class="panel stack receipt">${row('visit' + id(x), people[x.person][0], svcLabel(x) + ' · ' + dateLabel(x.d) + ' в ' + x.t, avatar(x.person))}${reviewBlock(x)}</div>`,
        )
        .join('') || empty('Сейчас нет переводов на проверке.')) +
      (list.some((x) => x.deposit.status !== 'review')
        ? sub('Другие записи') +
          list
            .filter((x) => x.deposit.status !== 'review')
            .map((x) =>
              row(
                'visit' + id(x),
                people[x.person][0] + ' · ' + money(x.deposit.amount),
                statusOf(x) + ' · ' + dateLabel(x.d),
                bankIcon(x.deposit.bank),
              ),
            )
            .join('')
        : '')
    );
  }
  function freeVisit(x) {
    wishes.delete(x);
    attachments.delete(x);
    if (x.bonus != null && s.offers[x.bonus]?.status === 'locked') s.offers[x.bonus].status = 'ready';
    delete x.bonus;
    delete x.quote;
    for (const k of ['deposit', 'person', 'svc', 'pending', 'comment', 'duration']) delete x[k];
    x.closed = false;
  }
  function expire() {
    if (reserved()?.deposit.until <= Date.now()) {
      if (!loading)
        task(async () => {
          await refresh();
          go('mine');
          note('Статус брони обновлён');
        });
      return true;
    }
    return false;
  }
  function tick() {
    if (expire()) return;
    const el = $('#ns-clock'),
      x = reserved();
    if (el && x) el.textContent = timerText(x);
  }

  function mine() {
    const own = ordered().filter((x) => x.person === owner),
      list = own.filter(upcoming),
      previous = own.filter((x) => !upcoming(x)).reverse();
    return (
      head('Мои записи', iconBtn('alerts', 'bell', 'Уведомления')) +
      `<div class="surface stack">${wave}${ornament()}<div class="row">${avatar(owner)}<div><h2>${people[owner][0]}</h2><p>${phone(owner)}</p></div></div><div>${history(owner).length} ${per(history(owner).length, 'завершённый визит', 'завершённых визита', 'завершённых визитов')} · ${list.length} впереди</div></div>` +
      (s.rejection
        ? `<div class="panel stack"><p>Мастер отклонил перевод за ${esc(s.rejection)}. Окно освобождено.</p>${compact('dismiss', 'Понятно')}</div>`
        : '') +
      act('book', 'Выбрать новую запись', 'bright') +
      row(
        'rewards',
        'Моя карта · ' + stamps(owner) + ' из ' + s.goal,
        availableReward()
          ? 'Доступна скидка ' + availableReward().rate + '%'
          : s.loyaltyOn
            ? 'Пригласить подругу · ' + inviteRateFor(owner) + '%'
            : 'Программа на паузе',
        I('gift'),
      ) +
      list
        .map((x) =>
          row(
            'visit' + id(x),
            dateLabel(x.d) + ' · ' + x.t,
            svcLabel(x) + ' · ' + statusOf(x),
            I('calendar-days'),
          ),
        )
        .join('') +
      (previous.length
        ? '<h3>Прошедшие записи</h3>' +
          previous
            .map((x) =>
              row(
                'again' + x.svc,
                svcLabel(x),
                dateLabel(x.d) +
                  ' · ' +
                  x.t +
                  (x.deposit?.status === 'review' ? ' · перевод на проверке' : ''),
                I('rotate-ccw'),
              ),
            )
            .join('')
        : '') +
      previous
        .filter((x) => {
          const a = raw.visits.find((v) => v.id === x.appointment);
          return canReview(a);
        })
        .map((x) =>
          act(
            'review' + raw.visits.findIndex((v) => v.id === x.appointment),
            'Оставить отзыв · ' + dateLabel(x.d),
          ),
        )
        .join('') +
      s.history
        .filter((y) => y.reviewable)
        .map((y) =>
          act('review' + raw.visits.findIndex((v) => v.id === y.id), 'Оставить отзыв · ' + dateLabel(y.d)),
        )
        .join('') +
      '<h2>История визитов</h2>' +
      history(owner)
        .map((x) =>
          row('again' + x.svc, esc(x.label), dateLabel(x.d) + ' · ' + money(x.sum), '', I('rotate-ccw')),
        )
        .join('')
    );
  }
  const fact = (icon, label, value) =>
    `<div class="flat"><small>${I(icon, 14)}${label}</small>${value}</div>`;
  function client(i) {
    if (i >= raw.clients.length) return note('Контакт удалён. История визитов сохранена.');
    const p = people[i],
      h = history(i),
      next = ordered().filter((x) => x.person === i);
    sheet(
      'Карточка клиента',
      `<div class="panel person stack"><div class="row">${avatar(i)}<div><h2>${p[0]}</h2><small>Последний визит · ${h.length ? dateLabel(h[0].d) : 'ещё не было'}</small></div></div>${clientBadges(i)}<div class="pair">${fact('phone', 'Телефон', phone(i))}${fact('at-sign', 'Telegram', p[2])}${fact('calendar-check', 'Визиты', h.length)}${fact('wallet', 'Оплачено', money(total(h)))}</div></div>${act('who' + i, 'Записать снова', 'primary')}${next.map((x) => row('visit' + id(x), dateLabel(x.d) + ' · ' + x.t, service(x.svc), I('calendar-days'))).join('')}${sub('Только для мастера', compact('editnote' + i, I('pencil', 14) + ' Изменить'))}<p class="quote">${esc(s.notes[i] ?? p[4]) || 'Заметок пока нет'}</p>${passReward(i)}${act('editcard' + i, I('sliders-horizontal', 16) + (s.personal[i] ? ' Индивидуальные скидки' : ' Настроить скидки клиента'))}<h3>История</h3>${h.map((y) => `<div class="between"><div>${esc(y.label)}<small>${dateLabel(y.d)}</small></div>${money(y.sum)}</div>${archive(y)}${legacyPhotos({ appointment: y.id })}`).join('')}`,
    );
  }
  const attachments = new Map();
  function visit(x) {
    const n = id(x),
      i = x.person,
      p = people[i],
      files = attachments.get(x) || {},
      d = x.deposit;
    if (s.role && d?.status === 'hold') {
      transferId = x.appointment;
      go('transfer');
      return;
    }
    const checking = d && d.status !== 'accepted';
    sheet(
      s.role ? 'Моя запись' : 'Карточка клиента',
      `<div class="panel stack person">${ornament()}<div class="between"><div class="row">${avatar(i)}<div><h3>${p[0]}</h3><span class="status ${x.pending ? 'amber' : 'free'}">${I(x.pending ? 'clock' : 'check', 14)}${statusOf(x)}</span></div></div>${s.role ? '' : iconBtn('person' + i, 'contact', 'История клиента')}</div>
 <div class="pair">${fact('calendar-days', 'Дата', dateLabel(x.d))}${fact('clock', 'Время', x.t + '–' + clock(end(x)))}${fact('sparkles', 'Услуга', svcLabel(x))}${fact('wallet', 'Стоимость', costOf(x))}${fact('phone', 'Телефон', phone(i))}${fact('at-sign', 'Контакт', p[2])}</div>
 ${x.comment ? `<p class="quote">${esc(x.comment)}</p>` : ''}${clientPhotos(wishes.get(x) || [])}${legacyPhotos(x)}</div>
 ${d ? (s.role ? `<p class="${checking ? 'amber' : 'free'}">${bankNames[d.bank]} · ${money(d.amount)} · ${checking ? 'на проверке' : 'оплачено'}</p>` : reviewBlock(x)) : ''}
 ${
   checking
     ? s.role
       ? act('close', 'Понятно', 'bright')
       : d.status === 'hold'
         ? act('cancel' + n, 'Снять бронь', 'danger')
         : ''
     : `${s.role ? '' : `<div class="trio">${['До', 'Образец', 'После'].map((l, k) => b(['original', 'ref', 'after'][k] + n, files[k] != null ? img(files[k], 'thumb') + l : I('image-plus', 16) + ' ' + l, 'action tiny')).join('')}</div>` + (x.pending ? act('confirm' + n, 'Подтвердить запись', 'primary') : act('pay' + n, I('wallet', 18) + ' Занести в кассу', 'primary'))}
 <div class="${s.role ? 'stack' : 'pair'}">${s.role ? '' : act('move' + n, 'Перенести')}${act('cancel' + n, 'Отменить', 'danger')}</div>`
 }`,
    );
  }

  function attach(n, k) {
    const x = s.slots[n],
      i = attachments.get(x)?.[k];
    sheet(
      ['До визита', 'Референс', 'После визита'][k],
      `${i != null ? img(i, 'lightbox') : ''}<label>Прикрепить фото к визиту<input type="file" accept="image/png,image/jpeg,image/webp" data-visit="${n}" data-kind="${k}"></label><small>Только для мастера. Не публикуется в портфолио.</small>${act('visit' + n, 'К записи')}`,
    );
  }
  const back = (a) => b(a, I('arrow-left', 21), 'round', 'aria-label="Назад"');
  const hiddenReviewIds = [];
  let feedbackId = null,
    reviewScore = 0,
    reviewImage = '';
  const labelsForScore = ['Нажмите на звезду', 'Очень плохо', 'Плохо', 'Нормально', 'Хорошо', 'Отлично'];
  const canReview = (a) =>
    a &&
    !a.review_published_at &&
    a.review_approved !== false &&
    (a.status === 'completed' ||
      (a.status === 'confirmed' &&
        Date.parse(a.slots.slot_time) + (a.ns_minutes || 150) * 60000 <= Date.now()));
  function clearReviewImage() {
    if (reviewImage) URL.revokeObjectURL(reviewImage);
    reviewImage = '';
  }
  function feedback() {
    const a = raw.visits.find((v) => v.id === feedbackId);
    const heading = head('Отзыв о визите', back('mine'));
    if (!canReview(a)) {
      const done = !!a?.review_published_at;
      return (
        heading +
        `<div class="surface stack feedback-finish">${wave}<div class="round">${I(done ? 'check' : 'clock', 26)}</div><h2>${done ? 'Спасибо за отзыв!' : 'Отзыв пока недоступен'}</h2><p>${done ? 'Ты уже оценила этот визит.' : 'Проверь время и статус визита в своих записях.'}</p></div>` +
        act('mine', 'Мои записи', 'primary wide')
      );
    }
    const when = new Date(a.slots.slot_time).toLocaleString('ru-RU', {
      timeZone: 'Europe/Moscow',
      day: 'numeric',
      month: 'long',
      hour: '2-digit',
      minute: '2-digit',
    });
    return (
      heading +
      `<div class="surface stack feedback-visit">${wave}<div class="row">${brand()}<div><h3>${esc(s.name)}</h3><small>${when} · МСК</small></div></div><h2>${esc(a.service)}</h2></div>
    <div class="panel stack feedback-score"><h2>Как прошёл визит?</h2>
      <div class="review-stars" role="group" aria-label="Оценка от 1 до 5">${[1, 2, 3, 4, 5].map((n) => b('score' + n, I('star', 32), '', 'aria-label="' + n + ' из 5" aria-pressed="false"')).join('')}</div>
      <span id="ns-score-label" aria-live="polite">${labelsForScore[0]}</span></div>
    <div class="panel stack feedback-fields"><label>Впечатления<textarea id="ns-reviewbody" rows="4" placeholder="Что понравилось? Что можно улучшить?" maxlength="1200"></textarea></label>
    <div id="ns-photo-draft" class="row" hidden><img alt="Фото для отзыва">${compact('clearreviewpic', 'Убрать фото')}</div>
    <label class="action review-file">${I('image-plus', 18)} Добавить фото<input type="file" id="ns-feedback-file" accept="image/jpeg,image/png,image/webp"></label>
    <small>Текст и фото необязательны. Отзыв появится в профиле мастера без твоего имени.</small></div>
    ${b('sendreview', 'Опубликовать отзыв', 'action wide primary', 'disabled')}`
    );
  }
  function reviewPage() {
    return (
      head('Отзывы', back(s.role ? 'book' : 'profile')) +
      `<h2 class="amber">${rating()}</h2>` +
      reviews
        .map(([i, num, txt], j) =>
          s.removed.includes(j)
            ? ''
            : `<div class="panel stack"><div class="row"><div class="grow"><h3>Клиент NailSpace</h3><span class="amber">${'★'.repeat(num)}</span></div>${s.role ? '' : b('del' + j, I('trash-2', 17), 'round', 'aria-label="Удалить отзыв"')}</div><p>${txt}</p>${reviews[j][4] ? '<img class="lightbox" src="' + endpoint + '?review_photo=' + reviews[j][3] + '">' : ''}</div>`,
        )
        .join('') +
      (!s.role && s.removed.length ? act('undo', 'Восстановить последний отзыв') : '')
    );
  }
  const selection = (d, i, action, except) =>
    `<div class="slots">${daySlots(d)
      .filter((x) => fits(x, i, except))
      .map((x) => act(action + id(x), x.t, 'bright'))
      .join('')}</div>`;

  const qrMark =
    '<svg role="img" aria-label="QR-код бота NailSpace" width="48" height="48" viewBox="0 0 41 41" shape-rendering="crispEdges"><rect width="41" height="41" fill="white"/><path fill="#101620" d="M4 4h1v1h-1zM5 4h1v1h-1zM6 4h1v1h-1zM7 4h1v1h-1zM8 4h1v1h-1zM9 4h1v1h-1zM10 4h1v1h-1zM13 4h1v1h-1zM15 4h1v1h-1zM16 4h1v1h-1zM19 4h1v1h-1zM22 4h1v1h-1zM23 4h1v1h-1zM24 4h1v1h-1zM25 4h1v1h-1zM26 4h1v1h-1zM28 4h1v1h-1zM30 4h1v1h-1zM31 4h1v1h-1zM32 4h1v1h-1zM33 4h1v1h-1zM34 4h1v1h-1zM35 4h1v1h-1zM36 4h1v1h-1zM4 5h1v1h-1zM10 5h1v1h-1zM13 5h1v1h-1zM18 5h1v1h-1zM21 5h1v1h-1zM22 5h1v1h-1zM23 5h1v1h-1zM24 5h1v1h-1zM28 5h1v1h-1zM30 5h1v1h-1zM36 5h1v1h-1zM4 6h1v1h-1zM6 6h1v1h-1zM7 6h1v1h-1zM8 6h1v1h-1zM10 6h1v1h-1zM12 6h1v1h-1zM13 6h1v1h-1zM17 6h1v1h-1zM19 6h1v1h-1zM20 6h1v1h-1zM21 6h1v1h-1zM22 6h1v1h-1zM23 6h1v1h-1zM24 6h1v1h-1zM25 6h1v1h-1zM27 6h1v1h-1zM28 6h1v1h-1zM30 6h1v1h-1zM32 6h1v1h-1zM33 6h1v1h-1zM34 6h1v1h-1zM36 6h1v1h-1zM4 7h1v1h-1zM6 7h1v1h-1zM7 7h1v1h-1zM8 7h1v1h-1zM10 7h1v1h-1zM12 7h1v1h-1zM13 7h1v1h-1zM16 7h1v1h-1zM17 7h1v1h-1zM18 7h1v1h-1zM20 7h1v1h-1zM22 7h1v1h-1zM24 7h1v1h-1zM25 7h1v1h-1zM27 7h1v1h-1zM30 7h1v1h-1zM32 7h1v1h-1zM33 7h1v1h-1zM34 7h1v1h-1zM36 7h1v1h-1zM4 8h1v1h-1zM6 8h1v1h-1zM7 8h1v1h-1zM8 8h1v1h-1zM10 8h1v1h-1zM14 8h1v1h-1zM16 8h1v1h-1zM17 8h1v1h-1zM20 8h1v1h-1zM21 8h1v1h-1zM24 8h1v1h-1zM25 8h1v1h-1zM27 8h1v1h-1zM28 8h1v1h-1zM30 8h1v1h-1zM32 8h1v1h-1zM33 8h1v1h-1zM34 8h1v1h-1zM36 8h1v1h-1zM4 9h1v1h-1zM10 9h1v1h-1zM14 9h1v1h-1zM15 9h1v1h-1zM21 9h1v1h-1zM25 9h1v1h-1zM27 9h1v1h-1zM30 9h1v1h-1zM36 9h1v1h-1zM4 10h1v1h-1zM5 10h1v1h-1zM6 10h1v1h-1zM7 10h1v1h-1zM8 10h1v1h-1zM9 10h1v1h-1zM10 10h1v1h-1zM12 10h1v1h-1zM14 10h1v1h-1zM16 10h1v1h-1zM18 10h1v1h-1zM20 10h1v1h-1zM22 10h1v1h-1zM24 10h1v1h-1zM26 10h1v1h-1zM28 10h1v1h-1zM30 10h1v1h-1zM31 10h1v1h-1zM32 10h1v1h-1zM33 10h1v1h-1zM34 10h1v1h-1zM35 10h1v1h-1zM36 10h1v1h-1zM13 11h1v1h-1zM14 11h1v1h-1zM16 11h1v1h-1zM18 11h1v1h-1zM19 11h1v1h-1zM21 11h1v1h-1zM23 11h1v1h-1zM24 11h1v1h-1zM28 11h1v1h-1zM7 12h1v1h-1zM8 12h1v1h-1zM10 12h1v1h-1zM11 12h1v1h-1zM15 12h1v1h-1zM19 12h1v1h-1zM21 12h1v1h-1zM24 12h1v1h-1zM28 12h1v1h-1zM33 12h1v1h-1zM34 12h1v1h-1zM4 13h1v1h-1zM5 13h1v1h-1zM6 13h1v1h-1zM8 13h1v1h-1zM9 13h1v1h-1zM12 13h1v1h-1zM13 13h1v1h-1zM15 13h1v1h-1zM16 13h1v1h-1zM20 13h1v1h-1zM24 13h1v1h-1zM25 13h1v1h-1zM26 13h1v1h-1zM27 13h1v1h-1zM29 13h1v1h-1zM31 13h1v1h-1zM32 13h1v1h-1zM34 13h1v1h-1zM4 14h1v1h-1zM6 14h1v1h-1zM8 14h1v1h-1zM10 14h1v1h-1zM11 14h1v1h-1zM14 14h1v1h-1zM15 14h1v1h-1zM16 14h1v1h-1zM17 14h1v1h-1zM20 14h1v1h-1zM26 14h1v1h-1zM27 14h1v1h-1zM29 14h1v1h-1zM30 14h1v1h-1zM31 14h1v1h-1zM36 14h1v1h-1zM4 15h1v1h-1zM8 15h1v1h-1zM12 15h1v1h-1zM13 15h1v1h-1zM16 15h1v1h-1zM18 15h1v1h-1zM22 15h1v1h-1zM24 15h1v1h-1zM25 15h1v1h-1zM26 15h1v1h-1zM29 15h1v1h-1zM31 15h1v1h-1zM32 15h1v1h-1zM34 15h1v1h-1zM4 16h1v1h-1zM8 16h1v1h-1zM9 16h1v1h-1zM10 16h1v1h-1zM11 16h1v1h-1zM12 16h1v1h-1zM13 16h1v1h-1zM14 16h1v1h-1zM16 16h1v1h-1zM18 16h1v1h-1zM19 16h1v1h-1zM20 16h1v1h-1zM23 16h1v1h-1zM25 16h1v1h-1zM28 16h1v1h-1zM29 16h1v1h-1zM30 16h1v1h-1zM36 16h1v1h-1zM5 17h1v1h-1zM6 17h1v1h-1zM11 17h1v1h-1zM13 17h1v1h-1zM16 17h1v1h-1zM20 17h1v1h-1zM21 17h1v1h-1zM22 17h1v1h-1zM24 17h1v1h-1zM25 17h1v1h-1zM27 17h1v1h-1zM29 17h1v1h-1zM31 17h1v1h-1zM33 17h1v1h-1zM35 17h1v1h-1zM4 18h1v1h-1zM7 18h1v1h-1zM9 18h1v1h-1zM10 18h1v1h-1zM11 18h1v1h-1zM13 18h1v1h-1zM14 18h1v1h-1zM17 18h1v1h-1zM18 18h1v1h-1zM19 18h1v1h-1zM23 18h1v1h-1zM28 18h1v1h-1zM29 18h1v1h-1zM33 18h1v1h-1zM34 18h1v1h-1zM7 19h1v1h-1zM8 19h1v1h-1zM11 19h1v1h-1zM12 19h1v1h-1zM13 19h1v1h-1zM15 19h1v1h-1zM16 19h1v1h-1zM20 19h1v1h-1zM23 19h1v1h-1zM24 19h1v1h-1zM27 19h1v1h-1zM29 19h1v1h-1zM31 19h1v1h-1zM33 19h1v1h-1zM34 19h1v1h-1zM4 20h1v1h-1zM5 20h1v1h-1zM6 20h1v1h-1zM10 20h1v1h-1zM11 20h1v1h-1zM12 20h1v1h-1zM14 20h1v1h-1zM15 20h1v1h-1zM16 20h1v1h-1zM17 20h1v1h-1zM18 20h1v1h-1zM19 20h1v1h-1zM20 20h1v1h-1zM21 20h1v1h-1zM22 20h1v1h-1zM29 20h1v1h-1zM30 20h1v1h-1zM31 20h1v1h-1zM32 20h1v1h-1zM33 20h1v1h-1zM35 20h1v1h-1zM9 21h1v1h-1zM12 21h1v1h-1zM16 21h1v1h-1zM17 21h1v1h-1zM20 21h1v1h-1zM21 21h1v1h-1zM22 21h1v1h-1zM24 21h1v1h-1zM25 21h1v1h-1zM26 21h1v1h-1zM28 21h1v1h-1zM30 21h1v1h-1zM31 21h1v1h-1zM32 21h1v1h-1zM33 21h1v1h-1zM36 21h1v1h-1zM5 22h1v1h-1zM6 22h1v1h-1zM9 22h1v1h-1zM10 22h1v1h-1zM11 22h1v1h-1zM16 22h1v1h-1zM17 22h1v1h-1zM20 22h1v1h-1zM22 22h1v1h-1zM23 22h1v1h-1zM24 22h1v1h-1zM25 22h1v1h-1zM26 22h1v1h-1zM27 22h1v1h-1zM30 22h1v1h-1zM32 22h1v1h-1zM33 22h1v1h-1zM34 22h1v1h-1zM36 22h1v1h-1zM5 23h1v1h-1zM6 23h1v1h-1zM7 23h1v1h-1zM9 23h1v1h-1zM11 23h1v1h-1zM12 23h1v1h-1zM14 23h1v1h-1zM15 23h1v1h-1zM16 23h1v1h-1zM24 23h1v1h-1zM26 23h1v1h-1zM27 23h1v1h-1zM28 23h1v1h-1zM29 23h1v1h-1zM30 23h1v1h-1zM33 23h1v1h-1zM34 23h1v1h-1zM35 23h1v1h-1zM4 24h1v1h-1zM5 24h1v1h-1zM7 24h1v1h-1zM10 24h1v1h-1zM11 24h1v1h-1zM13 24h1v1h-1zM15 24h1v1h-1zM16 24h1v1h-1zM20 24h1v1h-1zM21 24h1v1h-1zM23 24h1v1h-1zM24 24h1v1h-1zM28 24h1v1h-1zM29 24h1v1h-1zM31 24h1v1h-1zM33 24h1v1h-1zM35 24h1v1h-1zM4 25h1v1h-1zM5 25h1v1h-1zM7 25h1v1h-1zM9 25h1v1h-1zM11 25h1v1h-1zM14 25h1v1h-1zM25 25h1v1h-1zM26 25h1v1h-1zM30 25h1v1h-1zM31 25h1v1h-1zM32 25h1v1h-1zM33 25h1v1h-1zM35 25h1v1h-1zM4 26h1v1h-1zM7 26h1v1h-1zM8 26h1v1h-1zM10 26h1v1h-1zM13 26h1v1h-1zM14 26h1v1h-1zM15 26h1v1h-1zM18 26h1v1h-1zM21 26h1v1h-1zM26 26h1v1h-1zM28 26h1v1h-1zM30 26h1v1h-1zM33 26h1v1h-1zM35 26h1v1h-1zM36 26h1v1h-1zM4 27h1v1h-1zM7 27h1v1h-1zM8 27h1v1h-1zM9 27h1v1h-1zM12 27h1v1h-1zM13 27h1v1h-1zM18 27h1v1h-1zM19 27h1v1h-1zM20 27h1v1h-1zM22 27h1v1h-1zM24 27h1v1h-1zM31 27h1v1h-1zM34 27h1v1h-1zM4 28h1v1h-1zM5 28h1v1h-1zM6 28h1v1h-1zM8 28h1v1h-1zM10 28h1v1h-1zM15 28h1v1h-1zM16 28h1v1h-1zM20 28h1v1h-1zM28 28h1v1h-1zM29 28h1v1h-1zM30 28h1v1h-1zM31 28h1v1h-1zM32 28h1v1h-1zM33 28h1v1h-1zM12 29h1v1h-1zM13 29h1v1h-1zM16 29h1v1h-1zM19 29h1v1h-1zM23 29h1v1h-1zM26 29h1v1h-1zM27 29h1v1h-1zM28 29h1v1h-1zM32 29h1v1h-1zM34 29h1v1h-1zM4 30h1v1h-1zM5 30h1v1h-1zM6 30h1v1h-1zM7 30h1v1h-1zM8 30h1v1h-1zM9 30h1v1h-1zM10 30h1v1h-1zM12 30h1v1h-1zM14 30h1v1h-1zM16 30h1v1h-1zM18 30h1v1h-1zM20 30h1v1h-1zM21 30h1v1h-1zM22 30h1v1h-1zM23 30h1v1h-1zM25 30h1v1h-1zM26 30h1v1h-1zM28 30h1v1h-1zM30 30h1v1h-1zM32 30h1v1h-1zM34 30h1v1h-1zM4 31h1v1h-1zM10 31h1v1h-1zM13 31h1v1h-1zM14 31h1v1h-1zM18 31h1v1h-1zM21 31h1v1h-1zM23 31h1v1h-1zM27 31h1v1h-1zM28 31h1v1h-1zM32 31h1v1h-1zM33 31h1v1h-1zM34 31h1v1h-1zM35 31h1v1h-1zM4 32h1v1h-1zM6 32h1v1h-1zM7 32h1v1h-1zM8 32h1v1h-1zM10 32h1v1h-1zM12 32h1v1h-1zM14 32h1v1h-1zM15 32h1v1h-1zM16 32h1v1h-1zM21 32h1v1h-1zM22 32h1v1h-1zM25 32h1v1h-1zM27 32h1v1h-1zM28 32h1v1h-1zM29 32h1v1h-1zM30 32h1v1h-1zM31 32h1v1h-1zM32 32h1v1h-1zM33 32h1v1h-1zM35 32h1v1h-1zM4 33h1v1h-1zM6 33h1v1h-1zM7 33h1v1h-1zM8 33h1v1h-1zM10 33h1v1h-1zM12 33h1v1h-1zM14 33h1v1h-1zM15 33h1v1h-1zM17 33h1v1h-1zM18 33h1v1h-1zM19 33h1v1h-1zM23 33h1v1h-1zM25 33h1v1h-1zM28 33h1v1h-1zM29 33h1v1h-1zM31 33h1v1h-1zM33 33h1v1h-1zM34 33h1v1h-1zM35 33h1v1h-1zM4 34h1v1h-1zM6 34h1v1h-1zM7 34h1v1h-1zM8 34h1v1h-1zM10 34h1v1h-1zM16 34h1v1h-1zM25 34h1v1h-1zM26 34h1v1h-1zM28 34h1v1h-1zM32 34h1v1h-1zM33 34h1v1h-1zM35 34h1v1h-1zM36 34h1v1h-1zM4 35h1v1h-1zM10 35h1v1h-1zM13 35h1v1h-1zM14 35h1v1h-1zM17 35h1v1h-1zM18 35h1v1h-1zM19 35h1v1h-1zM21 35h1v1h-1zM33 35h1v1h-1zM34 35h1v1h-1zM35 35h1v1h-1zM36 35h1v1h-1zM4 36h1v1h-1zM5 36h1v1h-1zM6 36h1v1h-1zM7 36h1v1h-1zM8 36h1v1h-1zM9 36h1v1h-1zM10 36h1v1h-1zM14 36h1v1h-1zM16 36h1v1h-1zM19 36h1v1h-1zM21 36h1v1h-1zM23 36h1v1h-1zM25 36h1v1h-1zM26 36h1v1h-1zM27 36h1v1h-1zM28 36h1v1h-1zM30 36h1v1h-1zM32 36h1v1h-1z"/><rect x="16" y="16" width="9" height="9" rx="1" fill="white"/><image x="16.5" y="16.5" width="8" height="8" href="data:image/webp;base64,UklGRqoSAABXRUJQVlA4WAoAAAAgAAAAfwAAfwAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZWUDggvBAAALA8AJ0BKoAAgAA+FQiDQSEE4pN1BABRLGB2A5Un7fFfjX+N3ylV7+5/139NflDy6lX+Z1yx/uPuX7WH6P9gP9HP9r/eetj5gP2A/cn3V/8n+rvuV/uPqAf1v/JdY7+x3sAfsh6t3/E/b34Nf65/xf3M+A/9jf/31gGbl/Pvxb/eD1//DPiv5j+K/7H/4jTD/iH1B+jf2P9jf7R/wf9B7AHg76Jfxr/ID7Avwn+N/0r8d/3A/03JbzAeoF6ifMf7T/bv2D/vH7AdJX1x/uv5Y/zn7AP4r/Kf7L+TnwJ3vvlHsAfyD+o/6//B/tR/uPpT/hf81/l/3U/yHs1/J/7p/p/71+5X+j///4C/xr+d/37+xf47/d/4D/7/737o/Xd+xvsg/rf/4Df7RR6g7NN6jzVuGr4EO/TGI/ReGzDTx54ZD67m7IU3hlkwnQoJb93ZrAtu07fXvdQSYGW05EDXYVZneJ+8wqucyhFcEFxveIcj247k3TvZ4CedY5KC6zuYMdT/KdLn93DnLyIKqoVhLQPeGEEjBj6hkRese8bQNpw9WCj5WvG2hDwgpefMPGAp2aHqUesRcSuvhDVxNoYhrjTwGAmcL796kqsvwrB8sMPuSO2XCm8n/AoMMHuoGiez5vFN5TI5ka6QaCmvDQ7AAP7/p4aGx3/7Y2oeySLbf/7JRefn3ULf/1NK9rea/2qk6ec4MpsYCidQVgGMIjrG2ka3nJ4H4/RR/Qan4B1Z3MEg8I2f6vnkkcoPWzJ7moji+ZeEuWjuvQZSaKpVi6z/Xjx0oWNiPlgwd7g9KstGLl5tCw0y6ZuFLXgTYANwOCJ4cJK4jrfKNxgXOroo5NvenPch6YfSxJ3g06FgZcEWZeja72IDaUlXEoWkOcslDE7h5Z2JpxAUpfxTGEu7W03xEnUosd0gqB1LCrSKUM4zodLr6aG6nXF1PZSLw7MF+toLJlwCfq08kU6epcc0TtHZ6XZKoV5fjxptF+CZ71/XqdoP9NbGc9j8YTKEQdY//9VMnZu3C2oQ6S36ATJHsMDBtn1ALNGmZzCrL6zqiPm/8if0Z7mAyDgMfyhYXma2i5IKb7zm3el2JPY7LRFgNlDV3mixeH9t8CpHGzxp8oRTydfgm9wWv+cwE/UmjX4crxbVrg/Nj7SR7HGnao8FDMXz/SrsA7AUqjoNBnPjpKUeGTnAwyu4iLtmAa+mbLziG6dVyk3glHInFNVQ1Lma7Y8G2L6xrLNzdnxEWKdWLoz6u+jhRvTgFB/ndlE/VEG8HgDwTBpxIcaaDoZhN966kR3nKJhonqApUxAL0CTRWGPiRAjVI/t9eLQyRqtggyFoLwP//Mj056nsX8qTtjb1zFUwGH6tqDcslo/hXW//P96fLX3bzEhiNaFQmKuuqGXqmIvi2GjVzkSC5txUzHGvmuUkksnqvLhuo01KoQdKI8T3WvQ1Jckupa2zF3BftUWlBGv2UJyE+j4yPuQKBHHol02T2fNJI5CQpNT/2fL3eiTqImh1RuoEi6C2I9iy2izf3M0IYr3qNXXTlufEKQynTEeZH8OHUMWXv1+scDnb/PsUuX/jeMcxxfORskPxEzWIVT6tiojReBUeRxD2TypW5WNJM1+kq9r/mRXXUJ+Ro9Livk/ryx3L5U7IOofmoDA/579prLjEFWbr6sMB8Eyaqei/HEJfgu7a1JqgN2KyWGaicIiT73Tkn7F/V/CBsgxLczCdACPIFiFDiooaUE2RRFZFomIqZz45V/tsflzL1Kmlc71kMxgKYzQdaSeu+N6PULhZC//ZPe4paDcYWNz/QzS/bf7BA18B9+eaNW3rLvdBKeOimwhUZj6XnWvt5QYGoWmEOUjH8TSEB9G53lvK04ZOCCmMwxeLf+X23WyHVONLC4CLw4vLUiTt8BccZluGXBLUiqXhCTVzy0dG/73429la9gfThK6ihJGafvLKVaGUf32TgPlirhgV37cwMrAUSXpKttrUAJDOPFPAPs9ZpWsQTLnRwsLj+3xZLbnclo+AK2P7hL8nW1CEvEXGnR6aijd/SrnlvHgE/wRiefJK2gIlLwRmhoJtBwmzsKVx8Q+DUFmji+Trow9HnX+6vGiFZgL8rRC/qs+fZzv09I5eM7hNKYVt5gvHXylLgrJFVpK91Ib4grdo+lBE97WYI+5A4HdKGr2OgNcNEy+KUoJf27KV3XJAwYMGX4XU32DPQZl2HtPsGE44EFCP8a1oAphCCe+8yCqjLGH0Ov2ibrFGOCdkq6ElN8zBWWYtRhZ2yqOWMt6OgMrnZpyB+3V31Rff6h6gTAjOsqgh1NCpXw/H+DYhEoc6ZH9S2EzhvZnlwYP+JwEJLbCtx3WNazdOshgL8kYSjnAZYQZwXrBmSHjZRFcN1sjzgOmxwcEYsjKU7w1wlKrJgJAlmTOTYRQj+HvFFXH0CAMcLzdYs0ebj7t9Hwk0bM86a7ilS7Fmw+5kaoZVCKCdslQDiMxPly2mwhHpUhFsyWQkiwN1ZWyDGqkIGN3p9lVIs5vyzV7DpVf3dvLZu4DJJZgKa+EcoToTyT3+U0tEKbWWf0jtXqwD9vp22ODz5byBKwdL6wtcrqp982itNKNqv+zspDdsrRlEDRquOiAI6jENlXniqhoSl+tDjab7zFcjy2U6722vj5KXM2tzqJJL6cNBkpIqJujIYi9SYR4vPkPUCv8yCQF2JmcNuQIrogbfbx/K6iijGRdKlOhNBqammJMYqYgK1oO+dYk9rChXLJ/Tclp4Qum4oIE+BwF7G+PZNKENQafn4rGwffHzi40sqE1x+gJHdIY89LS6CXpaZS2jLzf7jxZuCZVC+gk+VmMGfIWIRo/OQAyD3C1OJPLYZb4+MGrMFcux9r8QN+HULV1tD+0ZInDGkpofazJhi/c+jKNoin802qSLraqunSSy6rHMnvc4g9B0OIqCbOjwmq+cVPk54WL6idMhbFh2N9rA5lpUFLoXIea3532SUTjXU4kfo3IsVtzlQxX++B7dVQNXqVXxl7K/C8Z1YdO5KnCkzr4YR8yPBKWfBUPKajRQDTB7Pq6ZQSSTLzWhSP8Q+KetW1gkrJDsx9rwlu7PuycigDTqyJW//lSTL1ARkC964vunbV6gtqB/9A4AB3TxqrNjCfXBB0eWff1S7vblFwH601+BE0/7LYdvuPKbEqSrbGmNK/cbNUyyAEyFg22m1DgXj5Em5Qb+V7Rb7nQ0Fs1WceSTDUwZHin2b+b6MOTAJ182hCCDHAZE2FLOnm5k2WB/WQaWILCJRndqwk6zFwx0zm8xl+OAy+cC3vvP10qqKb6yOmrthxfhhG35H0TduYHN9nC3SWDrtv6T7oi1dwrUOQdyhwpfmkvcWH43od52HQdBIei0/N3e2dIOyzPAsmb6fGIHG0vELeMQho3YUUwWPAVurE6tmtyCZYruTDy0d4iiUyx3oX4ZyF+0v/3QaEoQS6CZEkbHklhek9X+gz4QHMJlDijMSz8+Tixrsf/no7eCNtW5laZ+ENbM1qdbgXzw/L/7K8+qaMUdosYII9lCPTmMq85FW8HzCoAYJxpSOKeP9mNpciZn4FGj9E3+V/T5bDDeBisJy9pDQ2E6/SC3ZnOmn3tV9ExWu1cKfedHlO+tgGCAf+eia86LmFmRc1xNicfG+4383vP4AADdfMlZ5cSIoXGfzPvhpIde7gFcWgZ+CzQxBxbv3yxQrRvybkZDUbA9X+//DcJ/cK65UXX7g8uTX2BegmS3aRwdERT1m+RzVhrvcv/f5pbiF1/Kk2dRssO8+5ELEIw6GrG+tVtCHwZPetUvnsyJy8ciXGPAypHlSv/2Cvoc3IK5+T6vuZzopZkN9LAQnhPFy9HLiQ+sH/MtyYRCm7xPA6x3Qk++xGkSJdOdwKwD6Ezvm57YIw/+zoZNunXxv7Z/ABKKj7mtYk0S/9du7wsnkYsfFWaAhV3qAQ/p+1QVW+b6nHI4XjXq3yyWQhGCIFy9OI2qMqXgHN6pxCcawGh5kgBd6CIBhUKu5OZUxXWwabpM4XxgKwojJMQdko9leEOtERzjnMfZn9h9zlFnZMYp+MJCqam4Wqzvg2ts/Pm+BEeGl9zDELZi708mcpy2VNGp46pJs4dO987cVCuDapPkm8JCLkz4wQTf+VI2GyJtBWvr5E3Ko2oxboTZsmpqOnwFPyNKHqmyvbXl9/XLGXMR5q5COEE+SSM5Vb+9IbdfgSNOYmqS1Ar0UE+EGYncfPQCRi19RPKr7aehoSzhbTykGOsRlUhf+0rUgICqNMJbx6ejWo2P5W6Ui2TewBXrAdqSrqa1vZftXvtS0g3+RWuKjiqiyKS94BQrTgwffJgdGlFirXBXwa/TXb7YZiCYvIqQdUxOx1Nyx5yDQiptW20VgBuXT3UPt/nmQ2gLEfaxY2prq30M6StconvezIcFs7zl0L/iT8mEokVYjCB975zKh/YjQds0z1LTxVYZRc7U7ze6gMl9xUEgObDV1bo/11lRcHvWDLknK9gyNPhfCFyBbJOZAXqCJqcyJEiKSv9MwNpqIAQZFy/ZIlwNDABc7SKLZ/ZNR65Ta550pejNdP/MFDnsK6CNRohlRv7pwoPaJaQsuE6nzvam10hsDnx07P5aggz7LNromOk1F4PdhFf/Y5L0xhW4zigYvkcAQUBqiLsOslUgDQDo5yb2EwfNGfbk0TRSLI2f3of9fBX6xueua56K2s6jz2stm4wEqaLGP+p45rgQq9EJZh0fCY+cTpcUhxHS1Xq5GTPvhogTCKz1VhAPUb/rOQAzeMr6WSHtqmhNcPU6IGPhzAek6H9sSJVbEK/VdI2bilmp9qs51h8c9Sp+J3/d6v/uH/kxNXjDSLYPsqrRHvoHqeMhiDdXyQhKlKXNYpUTvEDtWAV0NRBtI9GMzlfro7gNYYYUHbzJXDhyF16YtTitd16QmqI61TEZzXOptwb/r3ra0P/+p1LF4bks+YRamVePrCLVrG86A0NDlUkJjlMQvJZHpFCBGse+mBZ/Y1ipUMUTuqmQEQUFdskgKd4UWGY3uyDYahyz5T8lOLxbs2V71zp+0je9dIsVwDcOM66z31x/BIiVtibHAFZT/T2FeG0LzK8LpQQzNIUmxUwa8vl1So8dM8y0g5ix6y8nzgKHFgkQBUaVbO3mILxw+BM2nwygFL8k/le9tykjh/3h+Zcr6z83D7T0YQoAQQpqG9499cc+zrIwhhncpYVgpkf5n2FVqH9cgklKylpzmrWmHBCt25R0U4l1hI27SVzKGRhO1qrI7QTYk+Rp6zIj9lmjIjljl9+ktcBQNZ20q8wnpXrzAvPCMYkiE0m3ngQYV1pCn7XwwiJ68g6wi7+4/UInPbmoKqbdpJum5Dsw0IwKolIBp2ph/U47+prsyzM0cayjePB7yBE7NGe321yJS0RvMu/EnNa1H+kNMGw6f2ynSGZOUgphtMPJBVN7xbMgwhlwuz8edE3Ek/zDp9iIwB7tWAw+ZNR4wJX+5LVXxgI0XoXqX+aORzWYn36YOBiq5oWL4o+AgYens398mqZfskOtX7V1GzHRdpkQxSGgrJmOyH3fQbYLYHdJ9GX/WncHFAyx5fEFsQN1UHBmP682aIq352Q0rXu9zdntGexIrnBpBVeTUTi4r+Q7TkXisrzHgpsNjSDPkinT+iP4BKPOHhfbkxxC4+GggxLW/Td/ZPVUEvWAqm3G87nKkwAAAA=="/></svg>';
  const themes = ['Айвори', 'Пудра', 'Сапфир', 'Обложка', 'Плёнка', 'Лён'];
  const palettes = [
    ['#f7f0e5', '#402e24', '#905526'],
    ['#fae3e7', '#531b32', '#993559'],
    ['#152047', '#ffffff', '#c8d6ff'],
    ['#100f18', '#fffdf8', '#ffdb95'],
    ['#55192a', '#fff3e1', '#efc99b'],
    ['#edeadd', '#1d392f', '#42654d'],
  ];
  const recipe = [
    [1, 4, 0, 1, 0],
    [0, 4, 1, 0, 10],
    [1, 4, 4, 0, 0],
    [0, 5, 5, 1, 28],
    [0, 4, 1, 0, 5],
    [0, 0, 1, 0, 7],
  ];
  const withPic = (i) => [1, 3, 4, 5].includes(i);
  const fonts = [
    'Georgia,serif',
    '"Nunito Sans",system-ui',
    'Impact,"Arial Narrow",sans-serif',
    '"Trebuchet MS",sans-serif',
    '"Playfair Display",Georgia,serif',
    'Oswald,Impact,sans-serif',
    'Manrope,"Segoe UI",sans-serif',
  ];
  const fontNames = ['Georgia', 'Nunito', 'Impact', 'Trebuchet', 'Playfair Display', 'Oswald', 'Manrope'];
  const spark =
    '<svg viewBox="0 0 32 32" class="spark" aria-hidden="true"><path d="M16 0C18 12 20 14 32 16C20 18 18 20 16 32C14 20 12 18 0 16C12 14 14 12 16 0"/></svg>';
  function artMarkup(i, scale, h, mini = false) {
    const [align, font, layout, caps, shade] = mini
      ? recipe[i]
      : [s.align, s.font, s.layout, s.caps, s.shade];
    const [bg, ink, gold] = mini ? palettes[i] : [s.bg, s.ink, s.gold];
    const photo = withPic(i) && (s.gallery.includes(s.pic) || s.pic === s.background) && photos[s.pic];
    const picture = photo && i !== 3 ? `<div class="media">${img(s.pic, '')}</div>` : '';
    const heading = mini ? 'Свободные окошки' : esc(s.title) || 'Свободные окошки';
    return `<div class="art" style="width:${300 * scale}px;height:${h * scale}px"><div class="canvas theme${i} ${mini ? 'mini' : ''} ${h === 533 ? 'story' : ''}" style="height:${h}px;transform:scale(${scale});color:${ink};--tone:${bg};--gold:${gold};--shade:${shade / 100};--dim:${shade}%;--qrDim:${mini ? 42 : Math.min(105, Math.max(58, 62 / scale))}px;--px:${s.left}%;--magnify:${s.zoom / 100};--soften:${s.blur}px;--crop:${s.crop ?? 50}%;font-size:${mini ? 14 : [12, 14, 16][s.size]}px;text-align:${align ? 'center' : 'left'};--align:${align ? 'center' : 'flex-start'};background-color:${bg};font-family:${esc(fonts[mini ? 1 : s.bodyfont])}">
 ${photo && i === 3 ? img(s.pic, 'cover') + '<div class="tint"></div>' : i === 2 ? etching : ''}
 <div class="topline">${s.badgeLogo ? '<img alt="" src="' + qrMark.match(/href="([^"]+)/)[1] + '">' : ''}<span>${esc(s.name)}</span><div class="ornament">${spark}</div></div>
 <div class="mast">${picture}<h2 style="font-family:${esc(fonts[font])};text-transform:${caps ? 'uppercase' : 'none'}">${heading}</h2>${s.subtitle ? `<div class="deck">${esc(s.subtitle)}</div>` : ''}</div>
 <div class="daysOut l${layout} ${align ? 'centered' : ''}">${mini ? entriesShort() : ''}</div>
 <div class="foot" style="flex-direction:${s.qrpos ? 'row' : 'row-reverse'}"><span>${s.contact ? `<em>Запись</em>${esc(s.contact)}` : ''}</span>${s.qr ? (mini ? qrMark : b('bigqr', qrMark, 'readcode', 'aria-label="Увеличить QR-код"')) : ''}</div></div></div>`;
  }
  const entryLine = ([d, times], more = false) =>
    `<div class="${more === true ? 'more' : ''}"><b>${datesFull[d]} · ${dates[d]}</b>${times.map((t) => '<span>' + t.slice(0, 5) + (t.length > 5 ? '<strong class="offer-price">' + t.slice(6) + '</strong>' : '') + '</span>').join('')}</div>`;
  const entriesShort = () =>
    [0, 1, 2]
      .filter((d) => free(d).length)
      .map((d) =>
        entryLine([
          d,
          free(d)
            .slice(0, 3)
            .map((x) => x.t),
        ]),
      )
      .join('');
  let stripOffset = 0;
  function showLooks() {
    const looks = $('.lookbook');
    if (!looks) return;
    const prev = looks.scrollLeft || stripOffset;
    const size = Math.max(
      54,
      Math.floor(
        (looks.clientWidth - (root.clientWidth <= 365 ? 26 : 40)) / (root.clientWidth <= 365 ? 3 : 4),
      ),
    );
    looks.innerHTML = [3, 1, 4, 5, 0, 2]
      .map((i) =>
        b(
          'theme' + i,
          artMarkup(i, size / 300, 375, true) + themes[i],
          '',
          `aria-pressed="${i === s.theme}" ${withPic(i) && !s.gallery.length && !s.background ? 'disabled' : ''}`,
        ),
      )
      .join('');
    looks.scrollLeft = prev;
    looks.onscroll = () => (stripOffset = looks.scrollLeft);
  }
  function copyPreview() {
    const small = $('.peekline .paperhost'),
      art = $('.sample .art');
    if (!small) return;
    if (!art) {
      small.replaceChildren();
      return;
    }
    const el = art.cloneNode(true),
      w = art.clientWidth,
      h = art.clientHeight;
    const k = Math.min(68 / w, 88 / h),
      can = el.querySelector('.canvas');
    el.style.width = w * k + 'px';
    el.style.height = h * k + 'px';
    can.style.transform += ' scale(' + k + ')';
    small.replaceChildren(el);
  }
  function updatePeek() {
    const tabs = $('.editor-tabs');
    if (!tabs) return;
    const peek = $('.sample').getBoundingClientRect().bottom < body.getBoundingClientRect().top + 42;
    tabs.classList.toggle('peeking', peek);
    const line = tabs.querySelector('.peekline');
    line.inert = !peek;
    line.setAttribute('aria-hidden', String(!peek));
  }
  body.addEventListener('scroll', updatePeek, { passive: true });

  const select = (key, label, options) =>
    `<div class="stack compact"><small>${label}</small>${b(key === 'font' ? 'fontpicker' : 'bodypicker', options[s[key]] + I('chevron-down', 16), 'fontbutton')}</div>`;
  const switcher = (key, label) =>
    `<label class="switch">${label}<input type="checkbox" data-flag="${key}" ${s[key] ? 'checked' : ''}></label>`;
  const optionButtons = (key, choices) =>
    `<div class="gridoptions">${choices.map((v, i) => b(key + i, v, '', 'aria-pressed="' + (s[key] === i) + '"')).join('')}</div>`;
  function entries() {
    return daysAll.slice(s.start, s.start + s.period).flatMap((d) => {
      const list = free(d)
          .filter((x) => !s.hotOnly || x.hot)
          .map((x) => x.t + (x.hot ? ' ' + hotLabel(x.hot) : '')),
        out = [];
      while (list.length) out.push([d, list.splice(0, list.slice(0, 4).some((t) => t.length > 5) ? 2 : 4)]);
      return out;
    });
  }
  function paper() {
    return '<div class="paperhost"></div>';
  }
  function showPaper() {
    const items = entries();
    root.querySelectorAll('.sample .paperhost,#ns-layer .paperhost').forEach((host) => {
      if (!items.length) {
        host.innerHTML = empty('На эти даты нет свободных окошек. Измените период или откройте график.');
        return;
      }
      const height = [375, 533, 300][s.format],
        limit = layer.contains(host) ? 424 : 302;
      const scale = Math.min(limit / height, (host.clientWidth || 270) / 300, 1.05);
      host.innerHTML = artMarkup(s.theme, scale, height) + '<div class="paging"></div>';
      const canvas = host.querySelector('.canvas'),
        box = host.querySelector('.daysOut');
      canvas.dataset.schedule = items
        .flatMap(([d, times]) => times.map((t) => isoDay(d) + ' ' + t))
        .join('|');
      const line = entryLine;

      function overflow() {
        return canvas.scrollHeight > height + 1 || canvas.scrollWidth > 301;
      }
      box.innerHTML = items.slice(0, Math.min(3, items.length)).map(line).join('');
      if (overflow()) canvas.classList.add('dense');
      box.innerHTML = line(items[0]);
      if (overflow()) {
        canvas.style.fontSize = '11px';
        canvas.querySelector('h2').style.fontSize = '1.38em';
        canvas.style.gap = '2px';
      }
      const slides = [];
      let html = '',
        last = -1;
      for (const item of items) {
        const str = line(item, last === item[0]);
        last = item[0];
        box.innerHTML = html + str;
        if (overflow() && html) {
          slides.push(html);
          html = line(item);
        } else html += str;
      }
      slides.push(html);
      s.slide = Math.max(0, Math.min(slides.length - 1, s.slide));
      box.innerHTML = slides[s.slide];
      if (overflow()) {
        const ratio = Math.min(1, (height - 4) / canvas.scrollHeight, 298 / canvas.scrollWidth);
        canvas.style.height = height / ratio + 'px';
        canvas.style.width = 300 / ratio + 'px';
        canvas.style.transform = 'scale(' + scale * ratio + ')';
      }
      if (slides.length > 1)
        host.querySelector('.paging').innerHTML =
          `<div class="between" style="margin-top:5px">${b('slide' + Math.max(0, s.slide - 1), I('chevron-left', 16), 'round', `aria-label="Назад" ${!s.slide ? 'disabled' : ''}`)}<small>${s.slide + 1} из ${slides.length}</small>${b('slide' + (s.slide + 1), arrow, 'round', `aria-label="Дальше" ${s.slide === slides.length - 1 ? 'disabled' : ''}`)}</div>`;
    });
    copyPreview();
    updatePeek();
    icons();
  }
  function posterControls() {
    if (s.section === 0)
      return `
 ${sub('Шаблоны', b('looknext', themes[s.theme] + ' · 6 стилей ' + I('arrow-right', 14), 'lookrow row', 'aria-label="Листать шаблоны"'))}
 <div class="lookbook" aria-label="Шаблоны публикации"></div>${posterExtras()}${segments('format', ['Пост', 'Сторис', 'Квадрат'], s.format)}
 ${sub('Фото из портфолио', compact('portfolio', 'Управлять', 'bare'))}
 ${s.gallery.length ? strip(s.gallery, 'usepic') : empty('Добавьте работу в портфолио.')}<label class="addphoto cursor-interaction">${I('image-plus', 18)} Загрузить своё фото<input type="file" id="ns-background" accept="image/jpeg,image/png,image/webp"></label>
 ${
   withPic(s.theme)
     ? `<div class="panel stack poster-range"><label><span id="ns-dimlabel">Тень · ${s.shade}%</span><input aria-label="Затемнение" id="ns-shade" type="range" min="0" max="90" value="${s.shade}"></label>
 <label><span id="ns-croplabel">Кадр · ${s.crop ?? 50}%</span><input aria-label="Положение фотографии" id="ns-crop" type="range" min="0" max="100" value="${s.crop ?? 50}"></label>${sliders()}<small>Потяните фото в макете или разведите два пальца для увеличения.</small></div>`
     : '<small>Выберите фото, чтобы открыть шаблон «Обложка».</small>'
 }`;

    if (s.section === 1)
      return (
        sub('Период', compact('pickstart', I('calendar-days', 15) + ' с ' + datesFull[s.start], 'quiet')) +
        segments('periodChoice', ['1 день', '3 дня', '7 дней', '30 дней'], [1, 3, 7, 30].indexOf(s.period)) +
        field('Заголовок', 'title', s.title, 40) +
        field('Подзаголовок', 'subtitle', s.subtitle, 54) +
        field('Контакты', 'contact', s.contact, 46) +
        switcher('qr', 'QR-код для записи') +
        '<small>QR открывает @nailspace_formbot.</small>' +
        segments('qrpos', ['QR слева', 'QR справа'], s.qrpos) +
        switcher('hotOnly', 'Только горячие окна') +
        switcher('badgeLogo', 'Логотип рядом с названием')
      );
    return (
      sub('Раскладка') +
      optionButtons('layout', ['Меню', 'Список', 'Карточки', 'Плитки', 'Пилюли', 'Постер']) +
      `<div class="trio colors">${field('Фон', 'bg', s.bg, 7, 'color')}${field('Акцент', 'gold', s.gold, 7, 'color')}${field('Текст', 'ink', s.ink, 7, 'color')}</div><div class="pair">${select('font', 'Заголовок', fontNames)}${select('bodyfont', 'Основной текст', fontNames)}</div>` +
      segments('size', ['Мельче', 'Обычно', 'Крупнее'], s.size) +
      segments('align', ['Слева', 'По центру'], s.align) +
      switcher('caps', 'Заголовок прописными')
    );
  }
  function poster() {
    const actions = () =>
      `${compact('pickstart', I('calendar-days', 15) + ' с ' + datesFull[s.start])}${b('preview', I('send', 15) + ' Поделиться', 'action primary tiny', entries().length ? '' : 'disabled')}`;
    return (
      head('Карточка окошек', back(s.from || 'home')) +
      `<div class="sample">${paper()}<div class="pair">${actions()}</div></div>
 <div class="editor-tabs"><div class="peekline" inert aria-hidden="true">${compact('topart', I('arrow-up', 16) + ' Наверх')}${b('preview', 'Поделиться', 'action primary tiny', entries().length ? '' : 'disabled')}<div class="paperhost" aria-hidden="true"></div></div>${segments('section', ['Шаблон', 'Подписи', 'Оформление'], s.section)}</div><div class="editor">${posterControls()}</div>${row('channel', 'Пост в канале', s.post ? 'Открыть публикацию' : 'Настроить публикацию', I('send'))}`
    );
  }

  const skins = [
    ['Электрик', '#306beb', '#171a23', '#0c0e14'],
    ['Лаванда', '#8360db', '#231f30', '#110e19'],
    ['Розовый кварц', '#c34979', '#2b1f2b', '#160e16'],
    ['Шампань', '#a07140', '#2a241f', '#16120f'],
    ['Полночь', '#475797', '#1a2030', '#080e1a'],
    ['Изумруд', '#088365', '#132622', '#071413'],
  ];
  function untilText(x) {
    const m = mins(x.t) - nowMinutes();
    return (
      [m >= 60 ? Math.floor(m / 60) + ' ч' : '', m % 60 ? (m % 60) + ' мин' : ''].filter(Boolean).join(' ') ||
      'минуту'
    );
  }
  function todayPanel() {
    const cnt = week.reduce((n, d) => n + visits(d).length, 0),
      all = week.reduce((n, d) => n + free(d).length, cnt);
    const val = s.hidden ? '•••• ₽' : money(total(payments().filter((x) => !x.d)));
    return `<div class="panel daily"><div class="between"><div><small>Выручка сегодня</small><div class="row"><h2>${val}</h2>${iconBtn('privacy', s.hidden ? 'eye-off' : 'eye', 'Скрыть или показать сумму')}</div></div>${b('deposits', I('credit-card', 18) + ' На проверке · ' + requestList().length, 'action tiny quiet')}</div><div class="between"><small>Занято за 7 дней</small><strong>${cnt} из ${all} окон</strong></div><div class="load"><i style="width:${(100 * cnt) / (all || 1)}%"></i></div></div>
 <div class="pair">${act('heattoday', I('zap', 17) + ' Горячие окна', 'fire')}${act('loyalty', I('gift', 17) + ' Лояльность')}</div>`;
  }
  const seasons = ['Без декора', 'Новый год', 'Хэллоуин', '1 сентября'];
  // Inline symbols stay outside the canvas used for exporting availability cards.
  const festiveStar = '<path fill="currentColor" d="M0-12Q1-1 9 0Q1 1 0 12Q-1 1-9 0Q-1-1 0-12"/>';
  const festiveLeaf =
    '<path d="M0 16L-13 18 -10 12 -23 2 -17 0 -19 -9 -9 -5 -11 -19 -5 -16 0 -26 5 -16 11 -19 9 -5 19 -9 17 0 23 2 10 12 13 18Z"/><path d="M0 24V-13M0 9L12 1M0 9L-12 1" stroke="#fff1cd" opacity=".8" fill="none" stroke-width="1.5"/>';
  const seasonalMarks = [
    '',
    `<g stroke="currentColor" stroke-width="1.45" stroke-linecap="round" fill="none">${[0, 60, 120, 180, 240, 300].map((a) => `<path transform="rotate(${a})" d="M0 0V-13M-4 -10L0 -6 4 -10"/>`).join('')}</g>`,
    '<path fill="currentColor" d="M-15 -6Q-8 -7 -3 -1L-2 -5L0 -3 2 -5 3 -1Q8 -7 15 -6Q11 -4 11 2Q5 0 0 8Q-5 0 -11 2Q-11 -4 -15 -6"/>',
    `<g transform="scale(.56)" fill="currentColor">${festiveLeaf}</g>`,
  ];
  function seasonalBadge(kind) {
    if (!kind) return '';
    const badges = [
      '',
      `<g transform="rotate(-16 21 20)">
       <path fill="#115849" d="M4 23Q12 11 25 15L39 10L32 18 42 17Q35 24 24 23L13 30 14 25Z"/>
       <g fill="none" stroke="#8bd4ac" stroke-width="1.5" stroke-linecap="round"><path d="M9 22L37 15M18 20L11 14M22 19L16 11M29 17L26 12M25 19L34 21M20 20L25 25M15 22L16 28"/></g>
       <path d="M4 23Q14 15 24 18T40 13" fill="none" stroke="#fff7df" stroke-width="2.8" stroke-linecap="round"/>
       <circle cx="11" cy="21" r="5" fill="#ca3e60"/><circle cx="19" cy="25" r="5" fill="#ee5455"/><circle cx="17" cy="16" r="5" fill="#efb343"/>
       <g fill="#fff5c9"><circle cx="15.5" cy="14.5" r="1.6"/><circle cx="9.5" cy="19.5" r="1.2"/><circle cx="18" cy="23" r="1.4"/></g>
       </g>`,
      `<g transform="rotate(-18 20 20)">
        <path d="M19 15Q19 7 26 6" fill="none" stroke="#98c068" stroke-width="3.7" stroke-linecap="round"/>
        <ellipse cx="20" cy="22" rx="15" ry="11" fill="#e36b24"/><ellipse cx="20" cy="22" rx="11" ry="12" fill="#ff9031"/><ellipse cx="20" cy="22" rx="6" ry="12" fill="#ffb747"/>
        <path fill="#482043" d="M10 19L17 21Q11 26 10 19M30 19L23 21Q29 26 30 19M12 25Q15 27 17 26V28H20V26Q25 27 28 25Q21 36 12 25"/>
        <path fill="#98c068" d="M19 11Q12 13 10 6Q17 5 19 11"/>
       </g>`,
      `<g transform="translate(30 19) rotate(23) scale(.5)" fill="#e98936">${festiveLeaf}</g>
        <g transform="translate(5 29) rotate(-44)">
        <rect x="4" y="-4.5" width="31" height="9" rx="2.5" fill="#ffaf32"/>
        <path d="M5-4.5L-3 0L5 4.5" fill="#ffe5b6"/><path d="M0-2L-3 0L0 2Z" fill="#493752"/>
        <path d="M6-2H27" stroke="#fff099" stroke-width="2"/><path d="M6 3H27" stroke="#e37527" stroke-width="2.5"/>
        <rect x="28" y="-4.5" width="8" height="9" rx="2" fill="#ff8792"/><rect x="25" y="-4.5" width="4.5" height="9" fill="#e5edf8"/></g>`,
    ];
    return `<svg aria-hidden="true" viewBox="0 0 48 38" class="festive-badge">${badges[kind]}<g transform="translate(39 8) scale(.45)" color="#fff4c2">${festiveStar}</g></svg>
    <svg aria-hidden="true" viewBox="-16 -16 32 32" class="festive-twin">${seasonalMarks[kind]}</svg>`;
  }
  function paintSeason() {
    const kind = s.season;
    if (app.dataset.season === String(kind)) return;
    app.dataset.season = kind;
    $('#ns-scenery')?.remove();
    if (!kind) return;
    const marks = [
      [4, 12, 21, -20],
      [82, 4, 13, 16],
      [97, 23, 20, 18],
      [2, 32, 13, 24],
      [67, 37, 11, 0],
      [96, 48, 26, -13],
      [3, 56, 24, 21],
      [14, 69, 14, -27],
      [97.5, 73, 17, 16],
      [69, 82, 24, -15],
      [3, 88, 16, 19],
      [93, 96, 24, 8],
      [36, 15, 12, 17],
      [29, 48, 18, -22],
      [77, 63, 12, 10],
      [45, 95, 14, -12],
      [2, 19, 10, 9],
      [98, 60, 10, -16],
      [2.4, 79, 12, 0],
      [96, 34, 11, 12],
    ];
    const field = document.createElement('div');
    field.id = 'ns-scenery';
    field.setAttribute('aria-hidden', 'true');
    field.innerHTML = marks
      .map(
        ([x, y, size, angle], i) =>
          `<svg viewBox="-16 -16 32 32" style="left:${x}%;top:${y}%;width:${size}px;rotate:${angle}deg;animation-delay:-${i * 1.7}s">${size < 15 ? festiveStar : seasonalMarks[kind]}</svg>`,
      )
      .join('');
    if (kind === 1) {
      // A single, sparse layer of snow between the floating decorations.
      field.insertAdjacentHTML(
        'beforeend',
        `<svg class="snow-dust" width="100%" height="100%">${Array.from(
          { length: 82 },
          (_, i) =>
            `<circle cx="${(i * 47) % 101}%" cy="${(i * 71 + i * i * 3) % 103}%" r="${0.55 + (i % 4) * 0.28}" fill="currentColor" opacity="${0.3 + (i % 5) * 0.12}"/>`,
        ).join('')}</svg>`,
      );
    }
    app.insertBefore(field, body);
  }
  function ornament(kind = s.season) {
    if (!kind) return '';
    const star = '<path d="M0 -5Q.6 -.6 4 0Q.6 .6 0 5Q-.6 .6 -4 0Q-.6 -.6 0 -5" fill="#fff3cd"/>';
    const bat =
      '<path fill="#331b40" stroke="#f8c9ff" stroke-width="1.1" stroke-opacity=".69" d="M-20 -6Q-10 -7 -3 -1L-2 -5L0 -3 2 -5 3 -1Q10 -7 20 -6Q14 -4 14 2Q5 0 0 8Q-5 0 -14 2Q-14 -4 -20 -6"/>';
    const leaf = festiveLeaf;
    const motif = [
      '',
      `<g stroke="#fff1ce" fill="none"><path d="M47 0V22M87 0V42"/><rect x="43" y="21" width="8" height="6" rx="2"/><circle cx="47" cy="44" r="18" fill="#fff" fill-opacity=".09"/>
      <g transform="translate(47 44)">${[0, 60, 120, 180, 240, 300].map((a) => `<path transform="rotate(${a})" d="M0 0V-13M-4 -10L0 -6 4 -10"/>`).join('')}</g>
      <path d="M87 37Q87 44 97 51Q87 57 87 65Q87 57 77 51Q87 44 87 37" fill="#ffdfa1"/></g>`,
      `<path fill="#ffcc84" d="M80 9A24 24 0 1 0 93 47A25 25 0 0 1 80 9"/><g transform="translate(41 48) rotate(-17)">${bat}</g><g transform="translate(82 30) rotate(14) scale(.63)">${bat}</g><g transform="translate(36 17) scale(.43)">${bat}</g>`,
      `<g transform="translate(54 32) rotate(29)" fill="#ffb951">${leaf}</g><g transform="translate(88 56) rotate(-24) scale(.62)" fill="#f57b57">${leaf}</g><g transform="translate(96 13) rotate(52) scale(.36)" fill="#ffe5ae">${leaf}</g>`,
    ];
    return `<svg class="ornament" viewBox="0 0 120 80" aria-hidden="true">${motif[kind]}<g class="glints"><g transform="translate(17 33)">${star}</g><g transform="translate(105 29) scale(.7)">${star}</g><g transform="translate(65 66) scale(.65)">${star}</g></g></svg>`;
  }
  function settings() {
    return (
      `<header class="appearance-head between">${back('profile')}<h1>Внешний вид</h1>${act('saveappearance', 'Сохранить', 'primary tiny')}</header>` +
      `<div class="surface stack">${wave}${ornament()}<span class="eyebrow">NAILSPACE</span><h2>${esc(s.name)}</h2><span>${skins[s.skin][0]}</span></div>` +
      sub('Тема студии') +
      '<div class="pair">' +
      skins
        .map(([name, color], i) =>
          b(
            'skin' + i,
            `<i style="background:${color}"></i>${name}${s.skin === i ? I('check', 15) : ''}`,
            'skin',
            'aria-pressed="' + (s.skin === i) + '"',
          ),
        )
        .join('') +
      '</div>' +
      sub('Праздничные детали') +
      '<div class="pair">' +
      seasons
        .map((title, i) =>
          b(
            'season' + i,
            (ornament(i) || I('minus', 18)) +
              '<span>' +
              title +
              '</span>' +
              (i === s.season ? checkedDot : ''),
            'season',
            'aria-pressed="' + (s.season === i) + '"',
          ),
        )
        .join('') +
      '</div>' +
      sub('Углы карточек') +
      segments('rounding', ['Мягкие', 'Обычные', 'Круглые'], [14, 24, 30].indexOf(s.radius || 24)) +
      switcher('motion', 'Плавные переходы') +
      switcher('haptic', 'Тактильный отклик') +
      '<small>Тема общая для мастера и клиентов. Отклик доступен на поддерживаемых устройствах.</small>'
    );
  }
  function pulse() {
    if (s.haptic && telegram?.HapticFeedback) {
      try {
        telegram.HapticFeedback.selectionChanged();
      } catch {}
      return;
    }
    if (s.haptic && navigator.vibrate && matchMedia('(pointer:coarse)').matches)
      try {
        navigator.vibrate(8);
      } catch {}
  }

  let pull = null;
  body.addEventListener(
    'touchstart',
    (e) => {
      if (
        body.scrollTop === 0 &&
        e.touches.length === 1 &&
        ['home', 'calendar', 'people', 'profile', 'book', 'mine', 'cash'].includes(s.page) &&
        !e.target.closest('.pass,.draggrip,.works,[data-hotid],input')
      ) {
        pull = { x: e.touches[0].clientX, y: e.touches[0].clientY, delta: 0 };
      }
    },
    { passive: true },
  );
  body.addEventListener(
    'touchmove',
    (e) => {
      if (!pull) return;
      const p = e.touches[0],
        distance = p.clientY - pull.y;
      if (distance < 0 || Math.abs(p.clientX - pull.x) > 50 || e.touches.length !== 1 || body.scrollTop > 0) {
        pull = null;
        $('.refresh')?.remove();
        return;
      }
      pull.delta = distance;
      if (distance < 6) return;
      if (!$('.refresh')) {
        app.insertAdjacentHTML('beforeend', '<div class="refresh">' + I('refresh-cw', 18) + '</div>');
        icons();
      }
      if (!reduced())
        $('.refresh').style.transform =
          'translateY(' + Math.min(60, distance * 0.53) + 'px) rotate(' + distance * 3 + 'deg)';
    },
    { passive: true },
  );
  for (const type of ['touchend', 'touchcancel'])
    body.addEventListener(type, () => {
      $('.refresh')?.remove();
      const ready = type === 'touchend' && pull?.delta > 80;
      pull = null;
      if (!ready) return;
      pulse();
      const section = body.firstElementChild;
      if (!reduced())
        section.innerHTML =
          '<div class="loading" role="status" aria-label="Обновление"><i></i><i></i><i></i><i></i></div>';
      setTimeout(
        () => {
          if (section.isConnected)
            task(async () => {
              try {
                await refresh();
              } finally {
                draw();
              }
            });
        },
        reduced() ? 0 : 450,
      );
    });
  function celebrate(title, detail) {
    sheet(
      title,
      '<div class="rewardcheck">' +
        I('check', 28) +
        '</div><p style="text-align:center">' +
        detail +
        '</p>' +
        act('close', 'Готово', 'primary'),
    );
  }

  let undoDay = null;
  function remember() {
    undoDay = {
      d: s.day,
      count: s.slots.length,
      windows: daySlots(s.day)
        .filter((x) => !busy(x) && !x.done)
        .map((x) => [id(x), !!x.closed, x.hot]),
      breaks: s.breaks.filter((x) => x.d === s.day),
    };
  }
  function timeTools() {
    return `<div class="row wraps">${compact('pause', I('coffee', 16) + ' Перерыв')}${compact('weekly', I('copy', 16) + ' Неделя')}${compact('clear', 'Выходной', 'danger')}${undoDay?.d === s.day ? compact('undoDay', I('undo-2', 15) + ' Отменить') : ''}</div>${s.breaks
      .filter((x) => x.d === s.day)
      .map((x) =>
        row(
          'removebreak' + s.breaks.indexOf(x),
          'Перерыв',
          x.t + ' – ' + clock(end(x)),
          I('coffee'),
          I('x', 17),
        ),
      )
      .join('')}`;
  }
  function timeline(day) {
    return (
      sub('План дня') +
      '<div class="timeline">' +
      day
        .map(
          (x) =>
            `<div class="moment ${busy(x) ? 'occupied' : ''}" data-event="${id(x)}">${busy(x) && !x.pending ? b('move' + id(x), I('grip-vertical', 18), 'draggrip', 'aria-label="Перенести визит" data-drag="' + id(x) + '"') : ''}${slotLine(x)}</div>`,
        )
        .join('') +
      '</div>' +
      (day.length
        ? '<small>Перетащите запись за точки на свободное время или нажмите на них для переноса.</small>'
        : empty('Добавьте первое окошко на этот день.'))
    );
  }
  let dragging = null,
    ignoreUntil = 0,
    holdTimer,
    holdStart;
  root.addEventListener('pointerdown', (e) => {
    let button = e.target.closest('[data-hotid]'),
      grip = e.target.closest('[data-drag]');
    if (grip) {
      grip.setPointerCapture(e.pointerId);
      dragging = { grip, y: e.clientY, id: +grip.dataset.drag };
      return;
    }
    if (!button) return;
    holdStart = [e.clientX, e.clientY];
    clearTimeout(holdTimer);
    holdTimer = setTimeout(() => {
      if (button.isConnected) {
        ignoreUntil = Date.now() + 510;
        heat(+button.dataset.hotid);
        pulse();
      }
    }, 480);
  });
  root.addEventListener('contextmenu', (e) => {
    if (e.target.closest('[data-hotid]')) e.preventDefault();
  });
  root.addEventListener('pointermove', (e) => {
    if (holdStart && Math.hypot(e.clientX - holdStart[0], e.clientY - holdStart[1]) > 9)
      clearTimeout(holdTimer);
    if (!dragging) return;
    const g = dragging,
      dy = e.clientY - g.y;
    if (Math.abs(dy) < 5 && !g.active) return;
    g.active = true;
    let el = g.grip.parentElement;
    el.style.translate = '0 ' + dy + 'px';
    el.classList.add('floating');
    let y = e.clientY,
      bb = body.getBoundingClientRect();
    if (y < bb.top + 55) body.scrollTop -= 10;
    if (y > Math.min(bb.bottom, nav.getBoundingClientRect().top) - 55) body.scrollTop += 10;
    g.dest = null;
    for (let r of body.querySelectorAll('[data-event]')) {
      let rect = r.getBoundingClientRect(),
        x = s.slots[+r.dataset.event],
        old = s.slots[g.id],
        on = r !== el && y >= rect.top && y <= rect.bottom && fits(x, old.svc, old);
      r.classList.toggle('dest', on);
      if (on) g.dest = x;
    }
  });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave'])
    root.addEventListener(type, (e) => {
      clearTimeout(holdTimer);
      holdStart = null;
      if (!dragging) return;
      const g = dragging;
      dragging = null;
      if (!g.active) return;
      ignoreUntil = Date.now() + 280;
      draw(false, true);
      if (type === 'pointerup' && g.dest) {
        moving = g.id;
        click('to' + id(g.dest));
      } else note('Выберите свободное время');
    });

  const solids = [
    '#ff6933',
    '#df4354',
    '#ab6376',
    '#c78167',
    '#ac804b',
    '#91729e',
    '#754bc4',
    '#516481',
    '#226a98',
    '#246753',
    '#138661',
    '#383139',
  ];
  const gradients = [
    '#ff8b67,#c5681f',
    '#ff6b52,#cc7905',
    '#ff427a,#cc4800',
    '#ff718a,#5146c4',
    '#9e53fb,#4200aa',
    '#bd7fd4,#7c497f',
    '#2786bd,#007579',
    '#19ae92,#068449',
    '#6476ed,#87468a',
    '#efad06,#916800',
  ].map((g) => 'linear-gradient(135deg,' + g + ')');
  const hotLabel = (h) => (h ? (h.up ? '+' : '−') + h.v + (h.unit ? ' ₽' : '%') : '');
  const mark = (x) => (x?.hot ? '<em class="hotflag">' + hotLabel(x.hot) + '</em>' : '');
  const hotStyle = (x) =>
    x?.hot ? 'style="background:' + x.hot.color + ';color:white;text-shadow:0 1px 3px #0006"' : '';
  const hotButton = (x, a = 'heat', sel = false) =>
    b(a + id(x), x.t + mark(x), 'hotbtn', hotStyle(x) + ' aria-pressed="' + sel + '"');
  function hotList() {
    let list = free(s.day);
    return list.length
      ? `<div class="stack panel heatlist"><div class="between"><h3 class="row"><span class="blue">${I('zap', 18)}</span>Горячие окна</h3>${iconBtn('heathelp', 'circle-help', 'Как настроить')}</div><small>Нажмите на время или зажмите окно в сетке.</small><div class="hotgrid">${list.map((x) => hotButton(x)).join('')}</div></div>`
      : '';
  }
  let hotEdit, hotId;
  function heat(n, refresh = false) {
    const x = s.slots[n];
    if (!x || !fits(x, shortest()) || s.role) return;
    if (!refresh) {
      hotId = n;
      hotEdit = { ...(x.hot || { up: 0, unit: 0, v: 10, color: solids[0] }) };
    }
    const h = hotEdit,
      pos = refresh ? layer.firstChild.scrollTop : 0;
    const dots = (list, start) =>
      list
        .map((c, i) =>
          b(
            'dot' + (i + start),
            h.color === c ? I('check', 19) : '',
            'dot',
            'style="background:' +
              c +
              '" aria-label="Цвет ' +
              (start + i + 1) +
              '" aria-pressed="' +
              (c === h.color) +
              '"',
          ),
        )
        .join('');
    sheet(
      'Горячее окно',
      `<div class="heatpreview panel row"><strong class="hotbtn" style="background:${h.color}">${x.t}${mark({ hot: h })}</strong><div><h3>${dates[x.d]}, ${dateLabel(x.d)}</h3><small>Цена меняется только для этого старта</small></div></div>
 <div class="stack compact"><small>Что сделать с ценой</small><div class="pair hotmodes">${['Скидка', 'Наценка'].map((l, i) => b('upmode' + i, l + '<small>' + (i ? 'В часы пик' : 'Заполнить окно') + '</small>', h.up === i ? 'primary' : '', 'aria-pressed="' + (h.up === i) + '"')).join('')}</div></div>
 <div class="stack compact"><small>Размер ${h.up ? 'наценки' : 'скидки'}</small>${segments('unitmode', ['Процент', 'Сумма, ₽'], h.unit)}
 <div class="hotnum"><strong>${h.up ? '+' : '−'}</strong><input type="number" min="1" step="1" aria-label="Значение" id="ns-hot" value="${h.v}"><strong>${h.unit ? '₽' : '%'}</strong></div>
 <div class="row wraps">${(h.unit ? [50, 100, 150, 200, 300, 500] : [5, 10, 15, 20, 30, 50]).map((v) => compact('discount' + v, hotLabel({ ...h, v }), v === h.v ? 'primary' : '')).join('')}</div></div>
 <div class="stack compact"><small>Цвет метки</small><div class="swatches">${dots(solids, 0)}<label class="colordot">${I('palette', 17)}<input type="color" value="${h.color.startsWith('#') ? h.color : solids[0]}" aria-label="Свой цвет" id="ns-customhot"></label></div><small>Градиенты</small><div class="swatches">${dots(gradients, 12)}</div></div>
 ${x.hot ? act('unheat', 'Снять метку и вернуть цену', 'danger') : ''}
 <div class="heatfoot"><p role="alert"></p>${act('applyheat', x.hot ? 'Сохранить изменения' : 'Сделать горячим', 'bright wide')}</div>`,
    );
    layer.firstChild.scrollTop = pos;
  }
  const applyRate = (value, h) =>
    !h ? value : Math.max(1, value + (h.up ? 1 : -1) * (h.unit ? h.v : Math.round((value * h.v) / 100)));
  function quote(x, i, bonus = null) {
    const h = bonus ? { unit: 0, v: bonus.rate, up: 0 } : x.hot,
      low = applyRate(s.services[i][1], h),
      high = applyRate(s.services[i][3], h);
    return {
      min: low,
      max: high,
      price: low === high ? money(low) : low + '–' + money(high),
      label: h ? (bonus ? 'По карте ' : 'Горячее окно ') + hotLabel(h) : '',
      amount: Math.min(low, s.amount),
    };
  }
  const useOffer = (x) => (!x.hot && s.useBonus ? availableReward() : null);
  const finalQuote = (x) => quote(x, s.sel, useOffer(x));
  function calcLine(x) {
    const q = finalQuote(x);
    return `<div class="panel stack compact"><div class="between"><span>${q.label || 'Стоимость услуги'}</span><strong class="free">${q.price}</strong></div>${q.label ? '<small>Обычная цена · ' + price(s.sel) + '</small>' : ''}<small>Предоплата ${money(q.amount)} входит в стоимость</small></div>`;
  }

  const pendingRewards = () => s.offers.filter((o) => o.status === 'pending');
  const availableReward = () =>
    s.loyaltyOn &&
    s.offers.filter((o) => o.owner === owner && o.status === 'ready').sort((a, b) => b.rate - a.rate)[0];
  const stamps = (i) =>
    Math.min(
      s.goal,
      Math.max(
        0,
        history(i).filter((y) => y.sum > 0).length -
          s.offers.filter((o) => o.owner === i && o.kind === 'visits').reduce((n, o) => n + o.goal, 0),
      ),
    );
  const stateLabels = {
    blocked: 'Не подходит',
    pending: 'На проверке',
    ready: 'Доступна',
    denied: 'Отклонена',
    locked: 'В брони',
    used: 'Использована',
  };
  const reason = (o) => (o.kind === 'visits' ? o.goal + ' оплаченных визитов' : 'Приглашение');

  function rewardPick(x) {
    const bonus = availableReward();
    if (!bonus) return '';
    return x.hot
      ? '<small>Карта не сочетается с горячим окном. Бонус останется у вас.</small>'
      : b(
          'bonus',
          I('gift', 19) +
            ' Применить скидку ' +
            bonus.rate +
            '% ' +
            I(s.useBonus ? 'circle-check' : 'circle', 18),
          'action ' + (s.useBonus ? 'primary' : ''),
          'aria-pressed="' + s.useBonus + '"',
        );
  }
  function cardNumber(i) {
    const number = previewMode ? '' : raw.clients.find((c) => c.id === clientIds[i])?.card;
    return number ? 'Карта № ' + esc(number) + ' · ' : '';
  }
  function passReward(i) {
    const n = stamps(i),
      offers = s.offers.filter((o) => o.owner === i),
      ready = offers.filter((o) => o.status === 'ready');
    return `<div class="member stack">${etching}${ornament()}<div class="between"><span class="eyebrow">NAILSPACE · CLUB</span>${I('sparkles', 19)}</div><div><h2>${people[i][0]}</h2><small>${cardNumber(i)}${ready.length ? 'Доступно скидок · ' + ready.length : 'Персональная карта'}</small></div><div class="stamps">${Array.from({ length: s.goal }, (_, j) => `<span style="animation-delay:${j * 50}ms" class="${j < n ? 'lit' : ''}">${j < n ? I('check', 16) : j === s.goal - 1 ? I('gift', 16) : j + 1}</span>`).join('')}</div><div class="between"><strong>${n} из ${s.goal} ${per(s.goal, 'визит', 'визита', 'визитов')}</strong><strong>Скидка ${stampRateFor(i)}%</strong></div></div>`;
  }
  function rewards() {
    return (
      head('Моя карта', back('mine')) +
      passReward(owner) +
      (raw.me.verified ? '' : act('phoneverify', 'Подтвердить телефон в чате')) +
      (s.loyaltyOn
        ? `<div class="panel stack"><h2>Приведи подругу · −${inviteRateFor(owner)}%</h2><p>Подруга впервые записывается по твоей ссылке. После её первого оплаченного визита мастер проверит приглашение.</p>${act('invite', I('send', 17) + ' Пригласить подругу', 'primary')}</div>`
        : empty('Бонусная программа приостановлена.')) +
      sub('Бонусы') +
      s.offers
        .filter((o) => o.owner === owner)
        .map(
          (o) =>
            `<div class="between panel"><div>${reason(o)}<small>${stateLabels[o.status]}</small></div><strong class="${o.status === 'ready' ? 'free' : 'soft'}">${o.rate ? '−' + o.rate + '%' : '—'}</strong></div>`,
        )
        .join('') +
      '<small>Одна скидка на запись по обычной цене. При отмене она возвращается. Отметки начисляются за оплаченные визиты.</small>' +
      act('book', 'Выбрать услугу', 'bright')
    );
  }

  function loyalty() {
    return (
      head('Лояльность', back('home')) +
      segments('rewardMode', ['Проверка', 'Условия'], s.rewardMode) +
      (s.rewardMode
        ? `<div class="stack panel">${switcher('loyaltyOn', 'Программа активна')}${field('За первую запись подруги с оплатой, %', 'inv', s.inviteRate, 2, 'number')}${field('Сколько визитов на карте', 'goal', s.goal, 2, 'number')}${field('Скидка по заполненной карте, %', 'stamp', s.stampRate, 2, 'number')}<small>Проценты от 1 до 50. От 3 до 10 визитов. Новые условия сохранят уже выданные скидки и заявки.</small><p role="alert"></p>${act('saverates', 'Сохранить условия', 'primary')}</div>`
        : `<div class="stack surface">${wave}<div class="between"><h2>${s.loyaltyOn ? 'Программа активна' : 'На паузе'}</h2>${iconBtn('rewardMode1', 'settings-2', 'Изменить условия')}</div><div class="pair"><div><span class="metric">${s.inviteRate}%</span><small>За подругу</small></div><div><span class="metric">${s.stampRate}%</span><small>За ${s.goal} ${per(s.goal, 'визит', 'визита', 'визитов')}</small></div></div></div>
 ${sub('На проверке · ' + pendingRewards().length)}
 ${
   pendingRewards()
     .map(
       (o) =>
         `<div class="stack panel"><div class="between"><h3>${people[o.owner][0]}</h3><strong class="free">−${o.rate}%</strong></div>${o.kind === 'invite' ? `<small>Приглашённая клиентка</small>${row('person' + o.guest, people[o.guest]?.[0] || 'Клиент', 'Первый визит · ' + money(history(o.guest).at(-1)?.sum || 0), avatar(o.guest))}<small>Проверьте первый визит и подтверждение номеров перед выдачей скидки.</small>` : reason(o)}<div class="pair">${act('denybonus' + s.offers.indexOf(o), 'Отклонить')}${act('grant' + s.offers.indexOf(o), 'Подтвердить', 'primary')}</div></div>`,
     )
     .join('') || empty('Все заявки рассмотрены.')
 }
 ${sub('История')}${s.offers
   .filter((o) => o.status !== 'pending')
   .map((o) =>
     row(
       'person' + o.owner,
       people[o.owner][0] + ' · ' + stateLabels[o.status],
       o.reason || reason(o) + ' · ' + o.rate + '%',
       I(o.status === 'blocked' ? 'shield-alert' : 'ticket'),
     ),
   )
   .join('')}`) +
      `<div class="panel stack"><h3 class="row">${I('shield-check')} Правила начисления</h3><p>Учитывается только первый оплаченный визит нового клиента по ссылке. Совпадения аккаунта или телефона и повторные приглашения блокируются.</p><small>Скидку выдаёт мастер. Один бонус действует один раз. С горячими окнами и другими скидками он не суммируется.</small></div>`
    );
  }

  const stampRateFor = (i) => s.personal[i]?.visits ?? s.stampRate;
  const inviteRateFor = (i) => s.personal[i]?.invite ?? s.inviteRate;
  function editCard(i) {
    sheet(
      'Условия карты',
      passReward(i) +
        '<p>Индивидуальные скидки для ' +
        people[i][0].split(' ')[0] +
        '</p>' +
        field('За приглашение, %', 'owninvite', inviteRateFor(i), 2, 'number') +
        field('За заполненную карту, %', 'ownstamp', stampRateFor(i), 2, 'number') +
        '<small>От 1 до 50%. Только для новых начислений. Общий порог посещений остаётся прежним.</small>' +
        act('ownrates' + i, 'Сохранить для клиента', 'primary') +
        (s.personal[i] ? act('resetcard' + i, 'Вернуть общие условия') : ''),
    );
  }
  const tags = ['Новый', 'VIP', 'Постоянный', 'Под наблюдением', 'Ограничен'];
  const matchSvc = (i) => (s.order.includes(s.matches[i]) ? s.matches[i] : null);
  const filtered = (p, i) =>
    i < raw.clients.length &&
    (!s.filter || s.filter === s.tags[i] + 1 || (s.filter === 6 && s.cancels[i] > 0));
  function clientBadges(i) {
    return `<div class="row wraps">${compact('tagclient' + i, tags[s.tags[i]] + ' · Изменить', 'quiet')}${compact('birthday' + i, I('cake', 16) + ' ' + (s.birthdays[i] ? s.birthdays[i].split('-').reverse().slice(0, 2).join('.') : 'День рождения'))}<small>Отмен · ${s.cancels[i]}</small></div>`;
  }
  const archives = new Map();
  function workTile(i, edit = false) {
    const j = matchSvc(i);
    const caption =
      j == null
        ? edit
          ? '<span class="work-caption"><b>+ Указать услугу</b></span>'
          : ''
        : `<span class="work-caption"><b>${service(j)}</b><strong>${price(j)}</strong></span>`;
    return b(
      'zoom' + i,
      img(i) + caption + (!edit && s.liked.includes(i) ? I('heart', 17) : ''),
      'work-tile',
    );
  }
  function portfolioShot(i) {
    const chosen = matchSvc(i);
    if (!publicPics.has(i) || !s.gallery.includes(i)) return sheet('Фото к записи', img(i, 'lightbox'));
    const summary =
      chosen == null
        ? '<h3>Дизайн из портфолио</h3>'
        : `<div><h3>${service(chosen)}</h3><small>${price(chosen)} · ${duration(chosen)}</small></div>`;
    const like = iconBtn(
      'like' + i,
      s.liked.includes(i) ? 'heart-minus' : 'heart',
      s.liked.includes(i) ? 'Из избранного' : 'В избранное',
    );
    const options = s.order
      .map(
        (j) => `<option value="${j}" ${chosen === j ? 'selected' : ''}>${service(j)} · ${price(j)}</option>`,
      )
      .join('');
    sheet(
      'Работа из портфолио',
      img(i, 'lightbox') +
        (s.role
          ? `<div class="between">${summary}${like}</div>${s.liked.includes(i) ? '<small class="free">В избранном</small>' : ''}${s.order.length ? act('want' + i, chosen == null ? 'Выбрать услугу для этого фото' : 'Хочу такой же дизайн', 'primary') : ''}`
          : `<label>Услуга по прайсу<select data-match="${i}"><option value="-1" ${chosen == null ? 'selected' : ''}>Только фото</option>${options}</select></label><small>Цена меняется вместе с прайсом.</small>${act('postpic' + i, 'На карточку окошек', 'primary')}`),
    );
  }
  function collection() {
    const groups = [
      [0, 'Все', s.gallery],
      [1, 'Избранное', s.gallery.filter((i) => s.liked.includes(i))],
      ...s.order
        .map((j) => [j + 2, service(j), s.gallery.filter((i) => matchSvc(i) === j)])
        .filter((g) => g[2].length),
    ];
    const unlinked = s.gallery.filter((i) => matchSvc(i) == null);
    if (unlinked.length && unlinked.length < s.gallery.length)
      groups.push([serviceIds.length + 2, 'Портфолио', unlinked]);
    const [active, , list] = groups.find((g) => g[0] === s.coll) || groups[0];
    return (
      head('Работы', back('book')) +
      '<div class="wraps row">' +
      groups
        .map(([id, label, items]) =>
          compact('coll' + id, label + ' · ' + items.length, active === id ? 'primary' : ''),
        )
        .join('') +
      '</div><div class="pair collection">' +
      list.map((i) => workTile(i)).join('') +
      '</div>' +
      (list.length ? '' : empty('Здесь пока нет работ.'))
    );
  }
  function archive(y) {
    const files = archives.get(y) || {},
      list = [files[0], files[1], files[2]];
    return list.some((i) => i != null)
      ? '<div class="trio">' +
          list
            .map((i, k) =>
              i == null
                ? '<div></div>'
                : b('zoom' + i, img(i) + '<small>' + ['До', 'Референс', 'После'][k] + '</small>', ''),
            )
            .join('') +
          '</div>'
      : '';
  }

  const ranges = [1, 7, 30, Infinity];
  const forecast = () =>
    ordered()
      .filter((x) => !x.pending && upcoming(x) && x.d < 7)
      .reduce((a, x) => a + (x.quote?.min ?? x.deposit?.min ?? s.services[x.svc][1]), 0);
  function stats(list, out) {
    const rev = total(list),
      cost = total(out),
      planned = ordered()
        .filter(upcoming)
        .reduce((n, x) => n + paidValue(x), 0);
    const days = [1, 7, 30, Math.max(1, ...list.concat(out).map((y) => 1 - y.d))][s.cashperiod],
      n = Math.min(days, 7);
    const bars = Array.from({ length: n }, (_, i) => {
      const from = 1 - days + Math.floor((i * days) / n),
        to = Math.floor(((i + 1) * days) / n) - days,
        part = (a) => total(a.filter((x) => x.d >= from && x.d <= to));
      return { from, to, income: part(list), expense: part(out) };
    });
    const max = Math.max(1, ...bars.flatMap((y) => [y.income, y.expense]));
    const j = s.bar ?? n - 1,
      z = bars[j] || bars.at(-1),
      delta = rev - cost;
    const chart = `<div class="panel stack"><div class="between"><h3>${dateLabel(z.from)}${z.to === z.from ? '' : ' – ' + dateLabel(z.to)}</h3><div><span class="free">+${money(z.income)}</span> <span class="amber">−${money(z.expense)}</span></div></div><div class="bars">${bars.map((y, i) => b('bar' + i, `<div><i style="height:${(y.income / max) * 84}px"></i><i style="height:${(y.expense / max) * 84}px"></i></div><small>${dateOf(y.from).getDate()}</small>`, '', 'aria-label="' + dateLabel(y.from) + '" aria-pressed="' + (z === y) + '"')).join('')}</div><div class="between"><small class="free">● Выручка</small><small class="amber">● Расходы</small></div></div>`;
    return `<div class="surface stack">${wave}<div class="between"><span class="eyebrow">После расходов</span>${I('wallet')}</div><div class="metric">${money(delta)}</div><div class="between"><span>Выручка ${money(rev)}</span><span>Расходы ${money(cost)}</span></div><small>${list.length} ${per(list.length, 'визит', 'визита', 'визитов')} · средний чек ${money(Math.round(rev / (list.length || 1)))}</small></div>${chart}
 <div class="pair"><div class="panel"><small>Получено за будущие визиты</small><h2>${money(planned)}</h2></div><div class="panel"><small>Прогноз на 7 дней</small><h2>от ${money(forecast())}</h2></div></div><small>В выручке только завершённые визиты. Прогноз включает предоплаты подтверждённых записей.</small>
 ${segments('ledger', ['Оплаты', 'Расходы', 'Услуги'], s.ledger)}`;
  }
  function expenses(list) {
    return (
      act('expense', I('plus', 18) + ' Добавить расход за сегодня', 'primary') +
      (list
        .map((y) =>
          row(
            'removeexpense' + s.expenses.indexOf(y),
            esc(y.label) + ' · ' + money(y.sum),
            dateLabel(y.d),
            I('receipt'),
            I('trash-2', 17),
          ),
        )
        .join('') || empty('Нет расходов'))
    );
  }
  function byService(list) {
    const totals = [...new Set(list.map((x) => x.label))]
      .map((l) => ({ l, sum: total(list.filter((x) => x.label === l)) }))
      .sort((a, b) => b.sum - a.sum);
    return (
      totals
        .map(
          (x) =>
            `<div class="stack compact panel"><div class="between"><strong>${esc(x.l)}</strong><span>${money(x.sum)}</span></div><div class="load"><i style="width:${(100 * x.sum) / (total(list) || 1)}%"></i></div></div>`,
        )
        .join('') || empty('За этот период оплат нет')
    );
  }
  const topics = [
    [
      'Новые записи',
      'Переводы на проверке',
      'Переносы и отмены',
      'До начала визита',
      'Бонусы и приглашения',
      'Изменения поста',
    ],
    [
      'Бронь и подтверждение',
      'Статус предоплаты',
      'Переносы и отмены',
      'До начала визита',
      'Моя карта',
      'После визита · отзыв',
    ],
  ];
  const timeNames = ['За 24 часа', 'За 2 часа', 'За час', 'За 30 минут'],
    leads = [1440, 120, 60, 30];

  const audiences = ['Все клиенты', 'С записью впереди', 'Записаны на завтра'];
  const segmentsMail = ['all', 'upcoming', 'tomorrow'];
  const linksMail = ['book', 'mine', 'none'];
  const mailCta = ['Выбрать время', 'Мои записи', 'Без кнопки'];
  const mailPresets = [
    [
      'Окошки',
      'calendar-plus',
      'Открыта запись 💅',
      'Появились свободные окошки на маникюр. Выберите удобное время в календаре.',
      'book',
    ],
    [
      'Визит',
      'clock-3',
      'До встречи в студии ✨',
      'Проверьте дату и время своего визита. Если планы изменились, пожалуйста, предупредите меня заранее.',
      'mine',
    ],
    [
      'Новости',
      'sparkles',
      'Новинки в студии',
      'В палитре появились новые оттенки. Покажу их на следующем визите!',
      'book',
    ],
  ];
  let mailStats,
    mailPoll,
    mailVersion = 0,
    confirmMail,
    stopMail,
    showLatest = false;
  const blankMail = () => ({ audience: 'all', title: '', body: '', link: 'book', silent: false });
  let mail = blankMail();
  const recipients = (n) => n + ' ' + per(n, 'получатель', 'получателя', 'получателей');
  function mailTiming({ held, audience, silent, stopped_at }) {
    if (stopped_at) return '';
    const expires = audience === 'tomorrow' && nowMinutes() >= 22 * 60;
    const delay = !held ? '' : expires
      ? 'После полуночи группа «Записаны на завтра» изменится. Будут пропущены из-за тихих часов · ' + held
      : 'После 09:00 МСК · ' + recipients(held) + ' в режиме тихих часов';
    const info = [silent && 'Без звука', delay].filter(Boolean).join(' · ');
    return info ? '<small class="mail-timing">' + info + '</small>' : '';
  }
  function statusCards() {
    if (!mailStats?.history.length) return '';
    return (
      sub('Последние рассылки', iconBtn('mailreload', 'refresh-cw', 'Обновить статус')) +
      mailStats.history
        .map((item, i) => {
          const pending = item.waiting + item.sending;
          return `<article class="panel stack compact mail-history"><div class="between"><strong>${esc(item.title)}</strong><small>${localTime(item.sent_at).slice(11, 16)} · ${dateLabel(daysFrom(item.sent_at))}</small></div>
        <div class="load"><i style="width:${(100 * item.sent) / Math.max(1, item.total)}%"></i></div>
        <div class="between"><strong>${item.sent} из ${item.total} отправлено</strong><small>${item.stopped_at ? 'Остановлена' : pending && pending === item.held ? 'Тихие часы' : pending ? 'В очереди · ' + pending : 'Завершена'}</small></div>
        ${mailTiming(item)}
        ${item.failed || item.skipped || item.unknown ? '<small>Ошибки · ' + item.failed + ' &nbsp; Пропущено · ' + item.skipped + ' &nbsp; Без ответа · ' + item.unknown + '</small>' : ''}
        ${item.waiting && !item.stopped_at ? compact('mailstop' + i, 'Остановить очередь', 'danger') : ''}</article>`;
        })
        .join('')
    );
  }
  async function mailUpdate() {
    clearTimeout(mailPoll);
    const version = ++mailVersion;
    try {
      const stats = await api('mailStatus');
      if (version !== mailVersion || s.page !== 'broadcast' || s.role) return;
      mailStats = stats;
      $('#ns-mailnum').textContent = recipients(stats.counts[segmentsMail.indexOf(mail.audience)]);
      {
        $('#ns-mailhistory').innerHTML = statusCards();
        icons();
        if (showLatest) {
          showLatest = false;
          body.scrollTop = body.scrollHeight;
        }
      }
      const active = stats.history.filter((h) => h.sending || (h.waiting && !h.stopped_at));
      if (active.length)
        mailPoll = setTimeout(() => {
          if (s.page === 'broadcast' && !s.role && !document.hidden) mailUpdate();
        }, active.every((h) => !h.sending && h.held === h.waiting) ? 60000 : 8000);
    } catch {
      if (s.page === 'broadcast' && $('#ns-mailnum'))
        $('#ns-mailnum').textContent = 'Обновить число получателей';
    }
  }
  function broadcast() {
    const idx = segmentsMail.indexOf(mail.audience);
    return (
      head('Рассылка', back('alerts')) +
      b(
        'mailaudience',
        wave +
          '<span class="mail-medal">' +
          I('users', 23) +
          '</span><span class="grow"><small>Получатели в Telegram</small><h2>' +
          audiences[idx] +
          '</h2><span id="ns-mailnum">' +
          (mailStats ? recipients(mailStats.counts[idx]) : 'Считаем получателей…') +
          '</span></span>' +
          I('chevron-right'),
        'surface mail-hero row',
      ) +
      `<div class="stack compact">${sub('Шаблоны', compact('mailblank', 'Очистить', 'bare'))}
       <div class="trio mail-templates">${mailPresets.map(([label, icon], i) => b('mailpreset' + i, I(icon, 19) + label, 'action tiny quiet')).join('')}</div></div>
       <div class="panel stack mail-editor">
       ${field('Заголовок', 'mailtitle', mail.title, 70)}
       <label><span class="between">Текст сообщения<small id="ns-mailcount">${mail.body.length} / 1500</small></span><textarea rows="4" id="ns-mailbody" placeholder="Напишите клиентам о свободных окошках или новостях студии" maxlength="1500">${esc(mail.body)}</textarea></label>
       <label>Кнопка в сообщении<select id="ns-maillink">${linksMail.map((l, i) => '<option value="' + l + '" ' + (mail.link === l ? 'selected' : '') + '>' + mailCta[i] + '</option>').join('')}</select></label>
       <label class="switch">Отправить без звука<input type="checkbox" id="ns-mailsilent" ${mail.silent ? 'checked' : ''}></label>
       <small>С 22:00 до 09:00 МСК обычные сообщения ждут утра. Без звука можно отправить сразу, если клиент сам не включил тихие часы.</small>
       </div>
       ${act('mailpreview', I('eye', 18) + ' Предпросмотр', 'primary wide')}
       ${act('mailtest', I('send', 16) + ' Отправить только себе', 'quiet wide')}
       <small>Один клиент получит одно сообщение. Отписавшимся не отправляем.</small>
       <div id="ns-mailhistory" class="stack">${statusCards()}</div>`
    );
  }
  function mailAction(key, num) {
    const trimmed = { ...mail, body: mail.body.trim(), title: mail.title.trim() };
    switch (key) {
      case 'mailreload':
        return mailUpdate();
      case 'mailaudience':
        if (!mailStats)
          return mailUpdate().then(() => {
            if (mailStats) return mailAction('mailaudience', 0);
          });
        return sheet(
          'Кому отправить',
          audiences
            .map((name, i) =>
              row(
                'mailsegment' + i,
                name,
                recipients(mailStats.counts[i]),
                I(['users', 'calendar-check', 'calendar-days'][i]),
                mail.audience === segmentsMail[i] ? I('check', 18) : '',
              ),
            )
            .join('') +
            '<small>Только личные чаты бота. Для выборки по дате учитываются подтверждённые записи по Москве.</small>',
        );
      case 'mailsegment':
        mail.audience = segmentsMail[num];
        draw(false, true);
        return;
      case 'mailblank':
        mail = blankMail();
        draw(false, true);
        return;
      case 'mailpreset': {
        const [, , title, body, link] = mailPresets[num];
        Object.assign(mail, { title, body, link });
        draw(false, true);
        return;
      }
      case 'mailtest':
      case 'mailpreview':
        if (!trimmed.title || !trimmed.body) {
          note('Добавьте заголовок и текст');
          return;
        }
        if (key === 'mailtest') return api('mailTest', trimmed).then(() => note('Тест отправлен только вам'));
        return api('mailPreview', trimmed).then(({ count, id, held }) => {
          confirmMail = id;
          const label = held && held === count ? 'В очередь' : trimmed.silent ? 'Отправить без звука' : 'Отправить';
          const cta = mailCta[linksMail.indexOf(trimmed.link)];
          sheet(
            'Предпросмотр',
            `<div class="mail-preview"><div class="row">${logo}<strong>NailSpace<small>Бот · личное сообщение</small></strong></div>
            <div class="mail-message"><strong>${esc(trimmed.title)}</strong><p>${esc(trimmed.body)}</p><i>NailSpace</i></div>
            ${trimmed.link === 'none' ? '' : '<div class="mail-link">' + cta + I('arrow-up-right', 16) + '</div>'}</div>
            <div class="between"><strong>${audiences[segmentsMail.indexOf(trimmed.audience)]}</strong><small>${recipients(count)}</small></div>
            ${mailTiming({ ...trimmed, held })}
            ${count ? '<small>Сообщения уйдут в личные чаты. Уже отправленные сообщения нельзя отозвать.</small>' + act('mailconfirm', I('send', 18) + ' ' + label + ' · ' + count, 'primary wide') : '<small>В этой группе пока нет доступных получателей.</small>'}
            ${act('close', 'К редактированию', 'quiet')}`,
          );
        });
      case 'mailconfirm':
        if (!confirmMail) return;
        return api('mailConfirm', { id: confirmMail }).then(() => {
          confirmMail = null;
          mail = blankMail();
          showLatest = true;
          draw(false);
        });
      case 'mailstop':
        stopMail = mailStats.history[num].id;
        return sheet(
          'Остановить рассылку?',
          '<p>Отменим оставшуюся очередь. Сообщения, которые уже переданы боту, могут дойти до клиентов.</p>' +
            act('mailstopnow', 'Остановить очередь', 'danger') +
            act('close', 'Назад'),
        );
      case 'mailstopnow':
        return api('mailStop', { id: stopMail }).then(() => {
          close();
          note('Очередь остановлена');
          return mailUpdate();
        });
    }
  }

  function alerts() {
    const r = s.role;
    return (
      head('Уведомления', back(r ? 'mine' : 'home')) +
      (r
        ? '<label class="switch">Рассылки мастера<input type="checkbox" data-announcements="yes" ' +
          (s.announcements ? 'checked' : '') +
          '></label><small>Можно отключить новости студии и оставить напоминания о визитах.</small>'
        : row('broadcast', 'Рассылка клиентам', 'Сообщение в чат бота', I('megaphone'))) +
      row('botchat', 'Чат NailSpace', r ? 'Сообщения клиенту' : 'Сообщения мастеру', I('send')) +
      `<div class="panel stack compact">${topics[r].map((l, i) => `<label class="switch">${l}<input type="checkbox" data-notice="${i}" ${s.notices[r][i] ? 'checked' : ''}></label>`).join('')}</div>
 ${r ? '' : '<label class="switch">После визита · занести в кассу<input type="checkbox" data-cashreminder="yes" ' + (s.cashReminder ? 'checked' : '') + '></label>'}
 ${sub('Напомнить о визите')}<div class="pair">${leads.map((v, i) => compact('lead' + v, timeNames[i], s.lead[r] === v ? 'primary' : '')).join('')}</div>
 <label class="switch">Тихие часы · 22:00–09:00<input type="checkbox" data-quiet="yes" ${s.quiet[r] ? 'checked' : ''}></label><small>После визита бот напишет утром, если окончание пришлось на тихие часы. Изменения записи и платежей приходят сразу.</small>${act('testchat', 'Отправить себе тест в Telegram', 'primary')}`
    );
  }

  const styleKeys =
    'theme format pic title subtitle contact qr qrpos align size caps shade crop ink gold bg bodyfont layout font zoom blur left badgeLogo'.split(
      ' ',
    );
  const styleData = () => Object.fromEntries(styleKeys.map((k) => [k, s[k]]));
  function applyDesign(data) {
    Object.assign(s, data);
    if (!s.gallery.includes(s.pic) && s.pic !== s.background) s.pic = s.gallery[0] ?? -1;
    s.slide = 0;
  }
  function posterExtras() {
    return `<div class="pair">${compact('favtheme', I('heart', 16) + (s.favThemes.includes(s.theme) ? ' Убрать' : ' В избранное'))}${compact('favlist', 'Избранное · ' + s.favThemes.length)}</div><div class="pair">${compact('savestyle', I('bookmark', 16) + ' Сохранить стиль')}${compact('styles', 'Мои стили · ' + s.styles.length)}</div>`;
  }
  const sliders = () =>
    [
      ['zoom', 'Масштаб', 100, 220, '%'],
      ['left', 'По горизонтали', 0, 100, '%'],
      ['blur', 'Размытие', 0, 12, ' px'],
    ]
      .map(
        ([key, l, min, max, u]) =>
          `<label><span>${l} · <output id="ns-o${key}">${s[key]}</output>${u}</span><input type="range" min="${min}" max="${max}" value="${s[key]}" data-range="${key}"></label>`,
      )
      .join('');
  let points = new Map(),
    gesture = null;
  const dist = () => {
    let [a, b] = points.values();
    return b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  function changePose() {
    for (let [key, name] of [
      ['left', '--px'],
      ['crop', '--crop'],
      ['zoom', '--magnify'],
      ['blur', '--soften'],
    ]) {
      for (const el of body.querySelectorAll('.art .canvas'))
        el.style.setProperty(
          name,
          key === 'zoom' ? s.zoom / 100 : key === 'blur' ? s.blur + 'px' : s[key] + '%',
        );
      let out = $('#ns-o' + key),
        inp = $('[data-range="' + key + '"]');
      if (out) out.value = s[key];
      if (inp) inp.value = s[key];
    }
    if ($('#ns-crop')) {
      $('#ns-crop').value = s.crop;
      $('#ns-croplabel').textContent = 'Кадр · ' + s.crop + '%';
    }
  }
  root.addEventListener('pointerdown', (e) => {
    const target = e.target.closest('.sample .art');
    if (!target || !withPic(s.theme) || e.target.closest('button')) return;
    points.set(e.pointerId, { x: e.clientX, y: e.clientY });
    target.setPointerCapture(e.pointerId);
    gesture = { x: e.clientX, y: e.clientY, l: s.left, y0: s.crop, d: dist(), z: s.zoom };
  });
  root.addEventListener('pointermove', (e) => {
    if (!points.has(e.pointerId) || !gesture) return;
    points.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const clamp = (v, max = 100, min = 0) => Math.round(Math.max(min, Math.min(max, v)));
    if (points.size > 1) s.zoom = clamp((gesture.z * dist()) / (gesture.d || 1), 220, 100);
    else {
      s.left = clamp(gesture.l - (e.clientX - gesture.x) * 0.5);
      s.crop = clamp(gesture.y0 - (e.clientY - gesture.y) * 0.5);
    }
    changePose();
  });
  for (let type of ['pointerup', 'pointercancel', 'lostpointercapture'])
    root.addEventListener(type, (e) => {
      if (points.delete(e.pointerId)) {
        gesture = null;
        points.clear();
        save();
      }
    });
  const save = () => {};
  function scheduleDiff() {
    const changes = [];
    const before = new Map(raw.slots.map((w) => [w.id, w]));
    for (const x of s.slots) {
      if (busy(x) || x.done || x.taken || x.d < 0 || (!x.d && mins(x.t) <= nowMinutes())) continue;
      const old = before.get(x.uid),
        status = x.closed ? 'closed' : 'available';
      if (old && old.status === status && JSON.stringify(old.hot || null) === JSON.stringify(x.hot || null))
        continue;
      changes.push({
        id: x.uid,
        time: fullTime(x),
        status,
        was: old?.status,
        oldHot: old?.hot || undefined,
        hot: x.hot || undefined,
      });
    }
    const add = s.breaks
      .filter((x) => !raw.pauses.some((w) => w.id === x.uid))
      .map((x) => ({ time: fullTime(x), duration: x.duration }));
    const remove = raw.pauses.filter((w) => !s.breaks.some((x) => x.uid === w.id)).map((w) => w.id);
    return { changes, add, remove };
  }
  const prefsData = () => ({
    announcements: s.announcements,
    cashReminder: s.cashReminder,
    on: s.notices[s.role],
    lead: s.lead[s.role],
    quiet: s.quiet[s.role],
    liked: s.liked.map((i) => imageIds[i]),
  });
  let prefQueue = Promise.resolve();
  function savePrefs() {
    if (previewMode) return;
    const data = prefsData();
    prefQueue = prefQueue.then(() => api('preferences', data)).catch(failure);
  }
  async function uploadPrivate(index) {
    if (publicPics.has(index)) return imageKeys[index];
    if (!fileMap.has(index)) throw new Error('Добавьте фото заново.');
    if (!imageKeys[index].startsWith('blob:')) return imageKeys[index];
    const r = await api('upload', { data: await readFile(fileMap.get(index)), kind: 'wish' });
    imageKeys[index] = r.path;
    return r.path;
  }
  function readFile(file) {
    return new Promise((ok, no) => {
      const reader = new FileReader();
      reader.onload = () => ok(reader.result);
      reader.onerror = no;
      reader.readAsDataURL(file);
    });
  }

  async function operate(a) {
    const key = a.replace(/[0-9]+$/, ''),
      num = Number(a.slice(key.length)),
      x = s.slots[num];
    if (a === 'retry') return boot();
    if (!liveReady) return;
    if (!s.order.length && ['again', 'new', 'who', 'rangeopen', 'add', 'preset', 'group'].includes(key)) {
      note(s.role ? 'Прайс пока пуст. Свяжитесь с мастером.' : 'Сначала добавьте услугу в прайс.');
      return;
    }
    if (key.startsWith('mail') && !s.role) return mailAction(key, num);
    const commit = async (op, data = {}, page = null, message = 'Сохранено') => {
      await api(op, data);
      await refresh();
      if (page) s.page = page;
      draw(!!page, !page);
      note(message);
    };
    if (
      previewMode &&
      ['reserve', 'botchat', 'review', 'saveprefs', 'phoneverify', 'invite', 'testchat', 'report'].includes(
        key,
      )
    ) {
      note('Вы смотрите профиль как мастер.');
      return;
    }
    if (s.page === 'settings' && pages[s.role].includes(a) && a !== 'settings')
      Object.assign(s, savedAppearance);
    switch (key) {
      case 'asclient':
      case 'returnmaster':
        if (raw.master) {
          previewMode = key === 'asclient';
          populate(raw);
          go(previewMode ? 'book' : 'home');
        }
        return;
      case 'saveappearance':
        await api('appearance', {
          skin: s.skin,
          season: s.season,
          radius: s.radius,
          motion: s.motion,
          haptic: s.haptic,
        });
        await refresh();
        draw(false, true);
        note('Оформление сохранено');
        return;
      case 'saveprofile':
        if (!val('name') || !val('city') || !val('nick'))
          return failure(new Error('Заполните имя, город и контакт'));
        return commit(
          'profile',
          {
            name: val('name'),
            city: val('city'),
            about: val('about'),
            nick: val('nick'),
            cover: imageIds[+val('cover')],
          },
          'profile',
        );
      case 'savebanks':
        readBank();
        {
          const v = bankDraft.banks[editBank];
          if (!Number.isInteger(bankDraft.amount) || bankDraft.amount < 1)
            return error('Укажите сумму в целых рублях.');
          if (
            !v.person ||
            !/^[+()0-9 -]{10,24}$/.test(v.number) ||
            ![10, 11].includes(v.number.replace(/\D/g, '').length)
          )
            return error('Проверьте ФИО и номер телефона получателя.');
          if (bankDraft.amount > Math.min(...s.order.map((i) => s.services[i][1])))
            throw new Error('Предоплата превышает цену услуги.');
          return commit(
            'payment',
            { index: editBank, amount: bankDraft.amount, details: v.number, recipient: v.person },
            'deposits',
            'Реквизиты сохранены',
          );
        }
      case 'reserve': {
        const y = s.slots[s.target];
        if (!y || !fits(y, s.sel)) {
          go('times');
          return;
        }
        if (reserved()) {
          go('transfer');
          return;
        }
        const q = finalQuote(y),
          files = [];
        for (const j of draft) files.push(await uploadPrivate(j));
        await api('book', {
          slot: y.uid,
          service: serviceIds[s.sel],
          min: q.min,
          max: q.max,
          amount: q.amount,
          comment: words,
          files,
          reward: useOffer(y)?.id,
        });
        draft = [];
        words = '';
        s.useBonus = false;
        s.chosen = false;
        delete s.target;
        await refresh();
        go('transfer');
        return;
      }
      case 'report':
        if (reserved()) {
          await api('report', { id: reserved().appointment });
          await refresh();
          go('mine');
          celebrate('Заявка на проверке', 'Мастер проверит перевод и подтвердит запись.');
        }
        return;
      case 'unhold':
        if (reserved()) return commit('cancel', { id: reserved().appointment }, 'book', 'Бронь отменена');
        return;
      case 'release':
      case 'block':
        return commit(
          'cancel',
          { id: x.appointment, slot: x.uid, close: key === 'block' },
          null,
          'Запись отменена',
        );
      case 'return':
      case 'lock': {
        const old = s.slots[moving];
        s.day = x.d;
        s.m = monthOf(x.d);
        s.calMode = 0;
        return commit(
          'move',
          { id: old.appointment, slot: old.uid, dest: x.uid, close: key === 'lock' },
          'calendar',
          'Запись перенесена',
        );
      }
      case 'acceptpay':
      case 'rejectpay':
        return commit(
          key === 'acceptpay' ? 'approve' : 'decline',
          { id: x.appointment },
          null,
          'Заявка обработана',
        );
      case 'confirm':
        return commit('confirm', { id: x.appointment, slot: x.uid }, null, 'Запись подтверждена');
      case 'paid':
        if (!val('sum') || !Number.isInteger(+val('sum')) || +val('sum') < 0 || +val('sum') > 9999999)
          return error('Укажите сумму в целых рублях от 0 до 9 999 999.');
        s.cashperiod = 0;
        s.ledger = 0;
        delete s.bar;
        return commit(
          'finish',
          { id: x.appointment, slot: x.uid, sum: +val('sum') },
          'cash',
          'Визит добавлен в кассу',
        );
      case 'finish': {
        const person = raw.clients[who]?.sourceId || raw.visits.find((v) => v.person === clientIds[who])?.id;
        if (!person) return error('У клиента нет истории записей');
        const q = quote(x, svc);
        s.day = x.d;
        s.m = monthOf(x.d);
        s.calMode = 0;
        return commit(
          'book',
          { person, service: serviceIds[svc], slot: x.uid, min: q.min, max: q.max },
          'calendar',
          'Запись создана',
        );
      }
      case 'remove':
      case 'undo': {
        const hidden = reviews.filter((_, i) => s.removed.includes(i)).map((v) => v[3]);
        const id =
          key === 'undo'
            ? ([...hiddenReviewIds].reverse().find((r) => hidden.includes(r)) ?? hidden.at(-1))
            : reviews[num]?.[3];
        if (!id) return;
        await api('moderate', { id, show: key === 'undo' });
        if (key === 'remove') hiddenReviewIds.push(id);
        else if (hiddenReviewIds.includes(id)) hiddenReviewIds.splice(hiddenReviewIds.indexOf(id), 1);
        await refresh();
        draw(false, true);
        note(key === 'undo' ? 'Отзыв восстановлен' : 'Отзыв скрыт');
        return;
      }
      case 'review':
        feedbackId = raw.visits[num]?.id;
        reviewScore = 0;
        go('feedback');
        return;
      case 'score': {
        if (s.page !== 'feedback' || num < 1 || num > 5) return;
        reviewScore = num;
        body.querySelectorAll('.review-stars button').forEach((btn, i) => {
          btn.setAttribute('aria-pressed', String(i === num - 1));
          btn.classList.toggle('filled', i < num);
          if (i < num)
            animatePart(
              btn.firstElementChild,
              [{ scale: '.84' }, { scale: '1.14', offset: 0.65 }, { scale: '1' }],
              195 + i * 25,
            );
        });
        $('#ns-score-label').textContent = labelsForScore[num];
        body.querySelector('[data-go="sendreview"]').disabled = false;
        return;
      }
      case 'clearreviewpic':
        clearReviewImage();
        $('#ns-feedback-file').value = '';
        $('#ns-photo-draft').hidden = true;
        $('#ns-photo-draft img').removeAttribute('src');
        return;
      case 'sendreview': {
        if (s.page !== 'feedback' || !s.role || !reviewScore || !feedbackId) return;
        const file = $('#ns-feedback-file').files[0];
        await api('review', {
          id: feedbackId,
          rating: reviewScore,
          text: val('reviewbody'),
          photo: file ? await readFile(file) : null,
        });
        const found = raw.visits.find((v) => v.id === feedbackId);
        if (found) found.review_published_at = new Date().toISOString();
        await refresh().catch(() => {
          for (const h of s.history) if (h.id === feedbackId) h.reviewable = false;
        });
        draw();
        return;
      }
      case 'saveexpense':
        return commit('expense', { label: val('category'), sum: +val('value') }, null, 'Расход добавлен');
      case 'delexpense':
        return commit('unexpense', { id: s.expenses[num].id }, null, 'Расход удалён');
      case 'removephoto':
        return commit('photo', { id: imageIds[num], remove: true }, null, 'Фото убрано');
      case 'savesvc':
        if (+val('low') < s.amount) return error('Цена ниже предоплаты.');
        return commit('service', {
          id: serviceIds[num],
          name: val('svc'),
          low: +val('low'),
          high: +(val('high') || val('low')),
          len: +val('len'),
        });
      case 'up':
      case 'down':
      case 'hidesvc':
      case 'unhide': {
        const ids = s.order.map((i) => serviceIds[i]),
          idx = ids.indexOf(serviceIds[num]);
        if (key === 'hidesvc') {
          if (ids.length <= 1) return error('Оставьте хотя бы одну услугу.');
          ids.splice(idx, 1);
        } else if (key === 'unhide') ids.push(serviceIds[num]);
        else {
          const j = idx + (key === 'up' ? -1 : 1);
          [ids[idx], ids[j]] = [ids[j], ids[idx]];
        }
        return commit('order', { ids });
      }
      case 'saverates':
        s.rewardMode = 0;
        return commit('rules', {
          inviteRate: +val('inv'),
          goal: +val('goal'),
          stampRate: +val('stamp'),
          loyaltyOn: s.loyaltyOn,
        });
      case 'grantyes':
      case 'denied':
        return commit(
          'decide',
          { id: s.offers[num].id, accept: key === 'grantyes' },
          null,
          'Заявка обработана',
        );
      case 'invite': {
        const link = bookingURL + '?start=ref_' + raw.me.code;
        sheet(
          'Пригласить подругу',
          '<p>Для получения скидки обеим участницам нужно подтвердить телефон в чате до первого визита подруги.</p><div class="bot-url">' +
            link +
            '</div>' +
            act('shareinvite', 'Поделиться в Telegram', 'primary') +
            act('copyinvite', 'Скопировать ссылку') +
            (raw.me.verified ? '' : act('phoneverify', 'Подтвердить телефон')),
        );
        return;
      }
      case 'shareinvite':
        telegram.openTelegramLink(
          'https://t.me/share/url?url=' +
            encodeURIComponent(bookingURL + '?start=ref_' + raw.me.code) +
            '&text=' +
            encodeURIComponent('Запишись в ' + s.name),
        );
        return;
      case 'copyinvite':
        copyBooking(bookingURL + '?start=ref_' + raw.me.code);
        return;
      case 'phoneverify':
      case 'botchat':
        telegram.openTelegramLink(bookingURL + (key === 'phoneverify' ? '?start=phone' : ''));
        return;
      case 'testchat':
        await api('test');
        note('Проверьте чат бота');
        return;
      case 'contacts':
        {
          const handle = s.nick
            .trim()
            .replace(/^(?:https?:\/\/)?t\.me\//i, '')
            .replace(/^@/, '')
            .replace(/\/$/, '');
          if (!/^[a-zA-Z0-9_]{4,32}$/.test(handle)) return note('Проверьте контакт мастера');
          const url = 'https://t.me/' + handle;
          if (telegram?.openTelegramLink) telegram.openTelegramLink(url);
          else window.open(url, '_blank', 'noopener');
        }
        return;
      case 'connect':
        return commit('connect', { handle: val('handle') }, 'channel', 'Канал подключён');
      case 'sharecard':
        return publishLive('native');
      case 'getcard':
        return publishLive('self');
      case 'senddemo':
        return publishLive();
      case 'refreshpost':
        return commit('update', {}, 'channel', 'Пост обновлён');
      case 'editpost':
        s.from = 'channel';
        s.section = 0;
        go('poster');
        return;
      case 'readphoto': {
        const file = raw.visits.flatMap((v) => v.appointment_photos || [])[num];
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'master_photo', initData: telegram.initData, fileId: file.file_id }),
        });
        if (!res.ok) throw new Error('Фото недоступно');
        sheet(
          'Фото визита',
          '<img class="lightbox" alt="Фото" src="' + URL.createObjectURL(await res.blob()) + '">',
        );
        return;
      }
    }
    const isGraph = [
      'toggle',
      'insert',
      'hide',
      'open',
      'clearday',
      'applyrange',
      'copyweek',
      'removebreak',
      'addpause',
      'undoDay',
      'applyheat',
      'unheat',
    ].includes(key);
    const clientKey = ['savenote', 'birthsave', 'settag', 'ownrates', 'resetcard'].includes(key);
    const before = clientKey || isGraph ? structuredClone(s) : null;
    click(a);
    if (isGraph) {
      const payload = scheduleDiff();
      if (payload.changes.length || payload.add.length || payload.remove.length) {
        try {
          tip.textContent = 'Сохраняем график…';
          await api('schedule', payload);
          const undo = undoDay;
          const order = s.slots.map((x) => fullTime(x));
          await refresh();
          if (undo) {
            undo.windows = undo.windows
              .map(([i, c, h]) => [s.slots.findIndex((x) => fullTime(x) === order[i]), c, h])
              .filter(([i]) => i >= 0);
            undo.previous = new Set(order.slice(0, undo.count));
          }
          undoDay = undo;
          draw(false, true);
          note('График сохранён');
        } catch (e) {
          undoDay = null;
          Object.assign(s, before);
          try {
            await refresh();
          } catch {}
          draw(false, true);
          throw e;
        }
      }
    }
    if (clientKey) {
      const i = key === 'settag' ? Math.floor(num / 10) : num;
      if (layer.querySelector('[role=alert]')?.textContent) return;
      try {
        await api('client', {
          id: clientIds[i],
          tag: s.tags[i],
          note: s.notes[i],
          personal: s.personal[i],
          birthday: s.birthdays[i],
        });
        if (key === 'ownrates' || key === 'resetcard')
          note(key === 'ownrates' ? 'Скидки сохранены' : 'Применены общие условия');
      } catch (e) {
        Object.assign(s, before);
        client(i);
        throw e;
      }
    }
    if (['like', 'lead'].includes(key)) savePrefs();
    if (['favtheme', 'keepstyle', 'dropstyle'].includes(key))
      await api('styles', { value: { styles: s.styles, favThemes: s.favThemes } });
  }
  function legacyPhotos(x) {
    if (s.role) return '';
    const refs = raw.visits.find((v) => v.id === x.appointment)?.appointment_photos || [];
    const all = raw.visits.flatMap((v) => v.appointment_photos || []);
    return refs
      .filter((f) => !f.file_id?.startsWith('reviews/'))
      .map((f) =>
        compact(
          'readphoto' + all.indexOf(f),
          'Фото из чата · ' + ({ ref: 'образец', before: 'до', review: 'отзыв' }[f.kind] || 'фото'),
        ),
      )
      .join('');
  }
  function channel() {
    const ch = raw.channel || {},
      p = s.post;
    return (
      head('Канал Telegram', back('home')) +
      `<div class="panel stack">${ch.id ? '<h2 class="free">' + esc(ch.title) + ' · подключён</h2>' : '<p>Добавьте @nailspace_formbot администратором с правами публикации и редактирования.</p>'}${field('Существующий канал', 'handle', ch.handle || '@nailspacelip', 100)}${act('connect', ch.id ? 'Проверить и сохранить' : 'Подключить канал', 'primary')}<small>Для закрытого канала введите числовой ID, начинающийся с −100.</small></div>` +
      (p
        ? `<div class="panel stack"><h3>Пост № ${p.message}</h3><p style="white-space:pre-line">${esc(p.text)}</p><small>${p.problem ? 'Ошибка обновления' : localTime(p.updated).slice(0, 16).replace('T', ' ') + ' МСК'}</small>${ch.sync ? switcher('auto', 'Автообновление каждые 5 минут') : '<small>Автообновление на паузе</small>'}${act('refreshpost', 'Обновить сейчас')}</div>`
        : '') +
      act('editpost', 'Редактор окошек', 'bright')
    );
  }
  async function publishLive(mode = 'channel') {
    if (mode === 'channel' && !raw.channel?.id) {
      go('channel');
      note('Подключите канал для публикации');
      return;
    }
    if (!entries().length) return note('Свободных окошек больше нет. Обновите график.');
    await document.fonts.ready;
    const art = layer.querySelector('.canvas');
    if (!art) return;
    await Promise.all([...art.querySelectorAll('img')].map((img) => img.decode()));
    const w = 900,
      k = w / art.offsetWidth,
      h = Math.round(art.offsetHeight * k);
    const days = art.querySelector('.daysOut'),
      footer = art.querySelector('.foot');
    const colors = getComputedStyle(days).color.match(/\d+/g).slice(0, 3).map(Number);
    const box = [days.offsetLeft, days.offsetTop, days.offsetWidth, footer.offsetTop - days.offsetTop - 4]
      .map((v) => Math.round(v * k))
      .concat(64, ...colors);
    if (mode === 'channel' && box[3] < 32) throw new Error('Уменьшите заголовок или размер текста.');
    const opts = {
      pixelRatio: k,
      width: art.offsetWidth,
      height: art.offsetHeight,
      style: { transform: 'none', scale: '1', borderRadius: '0' },
    };
    const fontsCSS = await htmlToImage.getFontEmbedCSS(art);
    const render = () => htmlToImage.toCanvas(art, { ...opts, fontEmbedCSS: fontsCSS });
    const snapshot = art.dataset.schedule;
    const first = await render();
    if (mode !== 'channel') {
      const result = await api('shareCard', {
        cover: first.toDataURL('image/jpeg', 0.96),
        snapshot,
        title: s.title,
        contact: s.contact,
        period: s.period,
        start: isoDay(s.start),
        hotOnly: s.hotOnly,
        toSelf: mode === 'self',
      });
      if (mode === 'self') {
        if (!result.sent) throw new Error('Проверьте чат бота.');
        close();
        note('Карточка в личном чате с ботом. Её можно переслать.');
        return;
      }
      if (!layer.contains(art)) return;
      try {
        telegram.shareMessage(result.id, (ok) => {
          if (!layer.contains(art)) return;
          if (ok) {
            close();
            note('Карточка отправлена');
          } else note('Карточка не отправлена. Можно выбрать чат ещё раз.');
        });
      } catch {
        throw new Error('Выбор чата недоступен. Получите карточку в чате бота и перешлите её.');
      }
      return;
    }
    days.style.visibility = 'hidden';
    let image;
    try {
      image = await render();
    } finally {
      days.style.visibility = '';
    }
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h + 64 + Math.ceil(s.period / 2) * 56;
    const ctx = out.getContext('2d');
    ctx.drawImage(image, 0, 0, w, h);
    const chars = '0123456789:. +-%,₽',
      cell = Math.floor(w / chars.length);
    ctx.fillStyle = 'black';
    ctx.fillRect(0, h, w, out.height - h);
    ctx.fillStyle = 'white';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    const f = getComputedStyle(days.querySelector('span')),
      l = getComputedStyle(days.querySelector('b'));
    ctx.font = f.fontWeight + ' 52px ' + f.fontFamily;
    const widths = [];
    Array.from(chars).forEach((ch, i) => {
      widths.push(Math.round(ctx.measureText(ch).width));
      ctx.fillText(ch, i * cell + cell / 2, h + 33, cell);
    });
    ctx.font = l.fontWeight + ' 34px ' + l.fontFamily;
    ctx.textAlign = 'left';
    ctx.letterSpacing = '1.3px';
    const labels = [];
    for (let i = 0; i < s.period; i++) {
      const d = i + s.start,
        str = (dateLabel(d) + ' · ' + (dates[d] || '')).toUpperCase();
      labels.push(Math.min(438, Math.ceil(ctx.measureText(str).width + 5)));
      ctx.fillText(str, 450 * (i % 2) + 3, h + 64 + Math.floor(i / 2) * 56 + 29, 436);
    }
    const { path } = await api('upload', { kind: 'channel', data: out.toDataURL('image/jpeg', 0.97) });
    await api('publish', {
      path,
      box,
      title: s.title,
      contact: s.contact,
      period: s.period,
      start: isoDay(s.start),
      auto: s.auto,
      hotOnly: s.hotOnly,
      style: { layout: s.layout, align: s.align, labels, widths, gold: s.gold, height: h },
      snapshot,
      cover: first.toDataURL('image/jpeg', 0.96),
    });
    await refresh();
    go('channel');
  }
  const views = {
    journal,
    broadcast,
    settings,
    loyalty,
    rewards,
    alerts,
    collection,
    channel,
    home,
    transfer: depositScreen,
    deposits: depositQueue,
    bankedit: bankSettings,
    calendar: schedule,
    people: clients,
    profile,
    reviews: reviewPage,
    feedback,
    services: servicesPage,
    book: clientBook,
    times,
    check,
    mine,
    poster,
    cash,
    editor,
    portfolio,
  };
  function theme(i) {
    s.theme = i;
    [s.bg, s.ink, s.gold] = palettes[i];
    [s.align, s.font, s.layout, s.caps, s.shade] = recipe[i];
    s.bodyfont = 1;
    s.zoom = 100;
    s.blur = 0;
    s.left = 50;
    s.slide = 0;
    if (!s.gallery.includes(s.pic) && s.pic !== s.background) s.pic = s.gallery[0] ?? -1;
  }
  const menus = [
    [
      ['home', 'layout-grid', 'Меню'],
      ['calendar', 'calendar-days', 'График'],
      ['people', 'users', 'Клиенты'],
      ['profile', 'circle-user-round', 'Профиль'],
    ],
    [
      ['book', 'calendar-plus', 'Запись'],
      ['mine', 'calendar-check', 'Мои записи'],
    ],
  ];
  let timer, returnTo;
  function icons() {
    if (globalThis.lucide) lucide.createIcons({ attrs: { 'stroke-width': 2 } });
  }
  function motion(el, y = 9, ms = 200) {
    if (!reduced())
      el.animate(
        [
          { opacity: 0.25, transform: 'translateY(' + y + 'px)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: ms, easing: 'cubic-bezier(.2,.8,.25,1)' },
      );
  }
  function draw(animate = true, keep = false) {
    const scroll = body.scrollTop;
    clearReviewImage();
    layer.replaceChildren();
    tip.textContent = '';
    $('#ns-switch').innerHTML = previewMode ? compact('returnmaster', 'Вернуться в кабинет мастера') : '';
    paint();
    body.dataset.screen = s.page;
    body.innerHTML = '<section>' + views[s.page]() + '</section>';
    body.scrollTop = keep ? scroll : 0;
    if (s.page === 'broadcast') mailUpdate();
    else clearTimeout(mailPoll);
    const tabs = menus[s.role],
      page =
        {
          journal: 'home',
          settings: 'profile',
          loyalty: 'home',
          rewards: 'mine',
          collection: 'book',
          channel: 'home',
          broadcast: 'home',
          alerts: s.role ? 'mine' : 'home',
          reviews: s.role ? 'book' : 'profile',
          feedback: 'mine',
          poster: s.from || 'home',
          services: 'profile',
          portfolio: 'profile',
          editor: 'profile',
          cash: 'home',
          deposits: depositBack,
          bankedit: depositBack,
          transfer: 'book',
          check: 'book',
          times: 'book',
        }[s.page] || s.page;
    renderTotal();
    renderMenu(tabs, page);
    bindPass();
    icons();
    if (s.page === 'poster') {
      showPaper();
      showLooks();
      updatePeek();
    }
    if (animate) {
      motion(body.firstElementChild);
      if (!reduced())
        for (const [i, el] of [...body.firstElementChild.children].slice(0, 6).entries())
          el.animate(
            [
              { opacity: 0.32, translate: '0 8px' },
              { opacity: 1, translate: '0 0' },
            ],
            { duration: 245, delay: i * 25, easing: 'ease-out', fill: 'backwards' },
          );
    }
  }
  function go(page) {
    if (page !== 'transfer') transferId = null;
    s.page = page;
    draw();
  }
  function note(t) {
    clearTimeout(timer);
    tip.textContent = t;
    timer = setTimeout(() => (tip.textContent = ''), 2600);
  }
  function sheet(title, text) {
    const first = !layer.firstChild;
    if (first) returnTo = document.activeElement;
    layer.innerHTML = `<div class="sheet stack" role="dialog" aria-modal="true" aria-label="${title}"><div class="between"><h2>${title}</h2>${b('close', I('x', 19), 'round', 'aria-label="Закрыть"')}</div>${text}<p role="alert"></p></div>`;
    layer.scrollTop = 0;
    icons();
    if (first) {
      motion(layer.firstChild, 80, 265);
      layer.querySelector('button').focus({ preventScroll: true });
    }
  }
  function close() {
    layer.replaceChildren();
    returnTo?.focus({ preventScroll: true });
  }
  function error(t) {
    const alert = layer.querySelector('[role=alert]') || body.querySelector('[role=alert]');
    if (alert) alert.textContent = t;
    else note(t);
  }
  function choices(a, svc, except) {
    const options = daysAll
      .map((d) =>
        daySlots(d).some((x) => fits(x, svc, except))
          ? `<h3>${datesFull[d]}</h3>${selection(d, svc, a, except)}`
          : '',
      )
      .join('');
    sheet('Выберите время', options || '<p>Подходящих окошек нет.</p>');
  }
  let who = 0,
    svc = 0,
    moving = 0;
  function moreActions(key, num, x) {
    switch (key) {
      case 'privacy':
        s.hidden = !s.hidden;
        draw(false, true);
        break;
      case 'journalTab':
        journalTab = num;
        draw(false);
        break;
      case 'receipt':
        journalReceipt(s.history[num]);
        break;
      case 'season':
        s.season = num;
        draw(false, true);
        break;
      case 'skin':
        s.skin = num;
        draw(false, true);
        break;
      case 'rounding':
        s.radius = [14, 24, 30][num];
        draw(false, true);
        break;
      case 'night':
        s.night = !s.night;
        draw(false, true);
        break;
      case 'pause':
        sheet(
          'Перерыв',
          `<p>${datesFull[s.day]}</p><div class="pair">${field('Начало', 'pa', '13:00', 5, 'time')}${field('Конец', 'pb', '14:00', 5, 'time')}</div><small>Скроем все старты, где услуга пересекается с перерывом.</small>${act('addpause', 'Добавить перерыв', 'primary')}`,
        );
        break;
      case 'addpause': {
        const t = val('pa'),
          e = val('pb'),
          duration = mins(e) - mins(t);
        if (!t || !e || duration <= 0) return error('Проверьте границы перерыва.');
        const y = { d: s.day, t, duration, pause: true };
        if (overlaps(y, duration)) return error('Здесь уже есть запись или перерыв.');
        remember();
        s.breaks.push(y);
        draw(false, true);
        break;
      }
      case 'removebreak':
        remember();
        s.breaks.splice(num, 1);
        draw(false, true);
        break;
      case 'weekly':
        sheet(
          'Шаблон недели',
          `<p>Повторить свободные старты и перерывы с ${datesFull[s.day]} по ${datesFull[Math.min(370, s.day + 6)]}.</p><small>Визиты, закрытые вручную окна и особые цены не копируются. Существующие окна сохранятся.</small>${[1, 2, 4].map((n) => act('copyweek' + n, 'На ' + n + ' ' + (n === 1 ? 'неделю' : 'недели'), n === 1 ? 'primary' : '')).join('')}`,
        );
        break;
      case 'copyweek': {
        let count = 0;
        for (let d = s.day; d < s.day + 7; d++)
          for (let j = 1; j <= num; j++) {
            const to = d + j * 7;
            if (to > 370) continue;
            for (const z of s.breaks.filter((y) => y.d === d)) {
              const v = { ...z, uid: undefined, d: to };
              if (!overlaps(v, v.duration)) {
                s.breaks.push(v);
                count++;
              }
            }
            for (const z of free(d))
              if (!daySlots(to).some((y) => y.t === z.t) && !overlaps({ d: to, t: z.t }, minLen())) {
                s.slots.push({ d: to, t: z.t });
                count++;
              }
          }
        undoDay = null;
        draw(false, true);
        note('Добавлено окон и перерывов · ' + count);
        break;
      }
      case 'undoDay': {
        if (undoDay?.d !== s.day) break;
        const prev = undoDay;
        if (
          prev.breaks.some((z) =>
            s.slots.some(
              (y) => (busy(y) || y.done) && y.d === z.d && mins(y.t) < end(z) && end(y) > mins(z.t),
            ),
          )
        ) {
          note('Уже есть новая запись');
          break;
        }
        for (const [i, closed, hot] of prev.windows) {
          let y = s.slots[i];
          if (!busy(y) && !y.done) Object.assign(y, { closed, hot });
        }
        for (const y of daySlots(s.day))
          if ((prev.previous ? !prev.previous.has(fullTime(y)) : id(y) >= prev.count) && !busy(y) && !y.done)
            y.closed = true;
        s.breaks = s.breaks.filter((z) => z.d !== s.day).concat(prev.breaks);
        undoDay = null;
        draw(false, true);
        note('График восстановлен');
        break;
      }
      case 'heattoday':
        s.day = 0;
        s.m = 0;
        s.calMode = 1;
        go('calendar');
        body.scrollTop = Math.max(0, ($('.heatlist') || $('.caltools')).offsetTop - 115);
        break;
      case 'heathelp':
        sheet(
          'Горячие окна',
          '<p>Задайте скидку или наценку на конкретную дату и время. Вся остальная сетка сохранит обычные цены.</p><p>Для горячих окон бонусы не действуют. Уже созданные брони сохраняют согласованную цену.</p>' +
            act('close', 'Понятно', 'bright'),
        );
        break;
      case 'heat':
        heat(num);
        break;
      case 'upmode':
        hotEdit.up = num;
        heat(hotId, true);
        break;
      case 'unitmode':
        if (hotEdit.unit !== num) {
          hotEdit.unit = num;
          hotEdit.v = num ? 100 : 10;
        }
        heat(hotId, true);
        break;
      case 'discount':
        hotEdit.v = num;
        heat(hotId, true);
        break;
      case 'dot':
        hotEdit.color = [...solids, ...gradients][num];
        heat(hotId, true);
        break;
      case 'applyheat':
      case 'unheat': {
        const y = s.slots[hotId],
          h = hotEdit;
        if (!fits(y, shortest())) return error('Окно уже недоступно');
        if (key === 'applyheat') {
          if (!Number.isInteger(h.v) || h.v < 1 || h.v > (h.unit ? 99999 : h.up ? 100 : 99))
            return error('Укажите целое число от 1 до ' + (h.unit ? 99999 : h.up ? 100 : 99));
          if (!h.up && h.unit && s.order.some((i) => fits(y, i) && s.services[i][1] <= h.v))
            return error('Скидка должна быть меньше цены самой доступной услуги.');
        }
        remember();
        if (key === 'unheat') delete y.hot;
        else y.hot = { ...h };
        draw(false, true);
        note(y.t + ' · ' + (hotLabel(y.hot) || 'Обычная цена'));
        break;
      }
      case 'bonus':
        s.useBonus = !s.useBonus;
        draw(false, true);
        break;
      case 'rewardMode':
        s.rewardMode = num;
        draw();
        break;

      case 'filter':
        s.filter = num;
        draw(false);
        break;
      case 'editcard':
        editCard(num);
        break;
      case 'ownrates': {
        const invite = Number(val('owninvite')),
          visits = Number(val('ownstamp'));
        if (![invite, visits].every((n) => Number.isInteger(n) && n >= 1 && n <= 50))
          return error('Укажите целые проценты от 1 до 50.');
        s.personal[num] = { invite, visits };
        client(num);
        break;
      }
      case 'resetcard':
        delete s.personal[num];
        client(num);
        break;
      case 'tagclient':
        sheet(
          'Статус клиента',
          tags.map((t, i) => act('settag' + (num * 10 + i), t, s.tags[num] === i ? 'primary' : '')).join('') +
            '<small>Ограничение закрывает самостоятельную запись. Существующие визиты сохраняются.</small>',
        );
        break;
      case 'settag': {
        let i = Math.floor(num / 10);
        s.tags[i] = num % 10;
        if (s.page === 'people') draw(false, true);
        client(i);
        break;
      }
      case 'birthday':
        sheet(
          'День рождения',
          field('Дата', 'birth', s.birthdays[num], 10, 'date') +
            act('birthsave' + num, 'Сохранить', 'primary'),
        );
        break;
      case 'birthsave':
        if (val('birth') && val('birth') > today) return error('Проверьте дату');
        s.birthdays[num] = val('birth');
        client(num);
        break;
      case 'like':
        s.liked = s.liked.includes(num) ? s.liked.filter((i) => i !== num) : [...s.liked, num];
        draw(false, true);
        portfolioShot(num);
        break;
      case 'coll':
        s.coll = num;
        draw(false);
        break;
      case 'want': {
        if (!draft.includes(num) && draft.length >= 5)
          return error('Уже добавлено 5 фото. Уберите одно из пожеланий.');
        if (!draft.includes(num)) draft.unshift(num);
        go('book');
        const chosen = matchSvc(num);
        if (chosen != null) selectService(chosen);
        else {
          s.chosen = false;
          draw(false, true);
          body.querySelector('.menu-panel')?.scrollIntoView({ block: 'nearest' });
        }
        if (chosen == null) note('Фото в пожеланиях. Выберите услугу.');
        break;
      }
      case 'after':
        attach(num, 2);
        break;
      case 'bar':
        s.bar = num;
        draw(false, true);
        break;
      case 'ledger':
        s.ledger = num;
        draw(false, true);
        break;
      case 'expense':
        sheet(
          'Расход за сегодня',
          field('Статья', 'category', 'Материалы', 40) +
            field('Сумма, ₽', 'value', '', 7, 'number') +
            act('saveexpense', 'Добавить расход', 'primary'),
        );
        break;

      case 'removeexpense':
        sheet(
          'Удалить расход?',
          esc(s.expenses[num].label) +
            ' · ' +
            money(s.expenses[num].sum) +
            act('delexpense' + num, 'Удалить', 'danger'),
        );
        break;

      case 'lead':
        s.lead[s.role] = num;
        draw(false, true);
        break;

      case 'favtheme':
        s.favThemes = s.favThemes.includes(s.theme)
          ? s.favThemes.filter((i) => i !== s.theme)
          : [...s.favThemes, s.theme];
        draw(false, true);
        break;
      case 'favlist':
        sheet(
          'Избранное',
          s.favThemes.map((i) => act('theme' + i, themes[i])).join('') ||
            empty('Добавьте любимые шаблоны сердечком.'),
        );
        break;
      case 'savestyle':
        sheet(
          'Сохранить стиль',
          field('Название', 'style', themes[s.theme], 32) + act('keepstyle', 'Сохранить', 'primary'),
        );
        break;
      case 'keepstyle':
        if (!val('style')) return error('Введите название');
        s.styles.unshift({ name: val('style'), design: styleData() });
        draw(false, true);
        note('Стиль сохранён');
        break;
      case 'styles':
        sheet(
          'Мои стили',
          s.styles
            .map(
              (z, i) =>
                `<div class="between">${row('loadstyle' + i, esc(z.name), themes[z.design.theme])}${iconBtn('dropstyle' + i, 'trash-2', 'Удалить стиль')}</div>`,
            )
            .join('') || empty('Сохраните первый стиль.'),
        );
        break;
      case 'loadstyle':
        applyDesign(s.styles[num].design);
        draw(false);
        break;
      case 'dropstyle':
        s.styles.splice(num, 1);
        draw(false, true);
        click('styles');
        break;
      case 'qrpos':
        s.qrpos = num;
        draw(false, true);
        break;

      default:
        return false;
    }
    return true;
  }
  function click(a) {
    const key = a.replace(/[0-9]+$/, ''),
      num = Number(a.slice(key.length)),
      x = s.slots[num];
    if (a === 'poster') {
      s.from = s.page;
      if (s.page === 'portfolio' && s.gallery.length) theme(3);
      s.start = s.page === 'calendar' ? s.day : 0;
      s.slide = 0;
      s.section = 0;
    }
    if (s.role && ['bankedit', 'deposits'].includes(a)) return;
    if (!s.role && a === 'bankedit') startBankEdit();
    if (!s.role && a === 'deposits' && !['bankedit', 'deposits'].includes(s.page))
      depositBack = s.page === 'profile' ? 'profile' : 'home';
    if (pages[s.role].includes(a)) {
      go(a);
      return;
    }
    if (moreActions(key, num, x)) return;
    switch (key) {
      case 'past':
        sheet(
          'Незавершённые визиты',
          ordered()
            .filter((y) => y.d < 0)
            .reverse()
            .map((y) =>
              row('visit' + id(y), people[y.person][0], dateLabel(y.d) + ' · ' + y.t + ' · ' + statusOf(y)),
            )
            .join(''),
        );
        break;
      case 'close':
        close();
        break;

      case 'weekback':
      case 'weekforward': {
        const start = Math.floor(s.day / 7) * 7 + (key === 'weekback' ? -7 : 7);
        s.day = daysAll.slice(start, start + 7).find((d) => free(d, s.sel).length) ?? start;
        delete s.target;
        draw(false);
        break;
      }
      case 'pick':
        s.target = num;
        draw(false, true);
        body.querySelector('[data-go="detailsstep"]')?.scrollIntoView({
          block: 'nearest',
          behavior: reduced() ? 'instant' : 'smooth',
        });
        break;
      case 'detailsstep':
        if (s.slots[s.target] && fits(s.slots[s.target], s.sel)) go('check');
        break;
      case 'erasepic':
        draft.splice(num, 1);
        draw(false, true);
        break;

      case 'copynumber': {
        const el = $('#ns-number'),
          r = document.createRange(),
          selection = window.getSelection();
        r.selectNodeContents(el);
        selection.removeAllRanges();
        selection.addRange(r);
        let ok = false;
        try {
          ok = document.execCommand('copy');
        } catch {}
        if (ok) {
          selection.removeAllRanges();
          note('Номер скопирован');
        } else note('Номер выделен. Выберите «Копировать».');
        break;
      }
      case 'abandon':
        sheet(
          'Отменить бронь?',
          `<p>Время снова станет доступно другим клиентам.</p>${act('unhold', 'Освободить время', 'danger')}${act('close', 'Оставить бронь')}`,
        );
        break;

      case 'editbank':
        if (s.role || s.page !== 'bankedit') break;
        readBank();
        editBank = num;
        draw(false, true);
        break;

      case 'approve':
      case 'decline': {
        if (x.deposit?.status !== 'review') break;
        const yes = key === 'approve';
        sheet(
          yes ? 'Подтвердить оплату?' : 'Отклонить перевод?',
          `<p>${people[x.person][0]} · ${money(x.deposit.amount)} · ${bankNames[x.deposit.bank]}</p><p>${dateLabel(x.d)} · ${x.t}</p><p class="soft">${yes ? 'Запись будет подтверждена. Предоплату учтём при завершении визита.' : 'Заявка будет отклонена, а время вернётся в онлайн-запись.'}</p>${act((yes ? 'acceptpay' : 'rejectpay') + num, yes ? 'Подтвердить' : 'Отклонить и открыть окно', yes ? 'primary' : 'danger')}${act('close', 'Назад')}`,
        );
        break;
      }

      case 'dismiss':
        delete s.rejection;
        draw(false, true);
        break;
      case 'fontpicker':
      case 'bodypicker': {
        const prop = key === 'fontpicker' ? 'font' : 'bodyfont';
        sheet(
          prop === 'font' ? 'Шрифт заголовка' : 'Основной текст',
          `<div class="fontlist stack">${fonts.map((v, i) => b(prop + 'chosen' + i, `<span style="font-family:${esc(v)}">${fontNames[i]} · Маникюр</span>${s[prop] === i ? I('check', 18) : ''}`, '', 'aria-pressed="' + (s[prop] === i) + '"')).join('')}</div>`,
        );
        break;
      }
      case 'fontchosen':
      case 'bodyfontchosen':
        s[key === 'fontchosen' ? 'font' : 'bodyfont'] = num;
        draw(false, true);
        break;

      case 'cashperiod':
      case 'calMode':
      case 'section':
      case 'format':
      case 'step':
      case 'align':
      case 'layout':
      case 'size':
      case 'slide':
        if (key === 'cashperiod') delete s.bar;
        s[key] = num;
        if (key === 'calMode') s.m = monthOf(s.day);
        if (key === 'slide') {
          showPaper();
          break;
        }
        if (key === 'section' || key === 'format') s.slide = 0;
        draw(false, !['calMode', 'section'].includes(key));
        if (key === 'section' && num !== 0) {
          const y = $('.sample').getBoundingClientRect().bottom - body.getBoundingClientRect().top - 2;
          body.scrollTo({ top: y, behavior: reduced() ? 'instant' : 'smooth' });
        }
        break;
      case 'openmonth':
        s.calMode = 1;
        s.m = monthOf(s.day);
        draw();
        break;
      case 'prevmonth':
      case 'nextmonth': {
        const dir = key === 'prevmonth' ? -1 : 1;
        if (layer.firstChild) picker(pickKind, pickMonth + dir);
        else {
          s.m += dir;
          s.day = daysAll.find((d) => monthOf(d) === s.m) ?? 0;
          draw(false);
        }
        break;
      }
      case 'clientmonth':
        picker('choose', monthOf(s.day));
        break;
      case 'pickstart':
        picker('startday', monthOf(s.start));
        break;
      case 'startday':
        s.start = num;
        s.slide = 0;
        draw(false, true);
        break;
      case 'choose':
      case 'day':
        delete s.target;
        s.day = num;
        s.m = monthOf(s.day);
        draw(false, true);
        break;
      case 'date':
        s.day = num;
        s.m = monthOf(num);
        if (s.page === 'home') {
          s.calMode = 1;
          go('calendar');
        } else if (!s.calMode) draw(false);
        else {
          draw(false, true);
          body.scrollTop = Math.max(
            0,
            (body.querySelector('.heatlist') || body.querySelector('.caltools')).offsetTop - 135,
          );
        }
        break;
      case 'toggle':
        remember();
        setTime(num);
        draw(false, true);
        break;
      case 'clear':
        sheet(
          'Закрыть окошки?',
          `<p>${datesFull[s.day]} · Закроются все свободные окна. Записи клиентов сохранятся.</p>${act('clearday', 'Закрыть окна', 'danger')}${act('close', 'Назад')}`,
        );
        break;
      case 'clearday':
        remember();
        for (const y of daySlots(s.day))
          if (!busy(y) && !y.done && upcoming(y) && (y.d || mins(y.t) > nowMinutes())) y.closed = true;
        draw(false, true);
        note('Свободные окна закрыты');
        break;
      case 'preset':
        rangeOpen(clock(Math.floor(num / 100) * 60), clock((num % 100) * 60));
        break;
      case 'rangeopen':
        rangeOpen();
        break;
      case 'group':
        rangeOpen(clock([360, 720, 1080, 0][num]), clock([719, 1079, 1439, 359][num]));
        break;
      case 'applyrange': {
        const start = mins(val('begin')),
          stop = mins(val('end')),
          step = +val('step');
        if (!val('begin') || !val('end') || start > stop) return error('Проверьте начало и конец диапазона.');
        let added = 0,
          tried = 0;
        remember();
        for (let t = start; t <= stop; t += step) {
          tried++;
          added += setTime(t, true);
        }
        if (!added)
          return error(
            'Нет новых стартов. Проверьте уже открытые окна, закрытые вручную и пересечения с визитами.',
          );
        draw(false, true);
        note('Добавлено ' + added + ' · пропущено ' + (tried - added));
        break;
      }
      case 'editnote':
        sheet(
          'Заметка мастера',
          field('Видна только вам', 'note', s.notes[num] ?? people[num][4], 140) +
            act('savenote' + num, 'Сохранить', 'primary'),
        );
        break;
      case 'savenote':
        s.notes[num] = val('note');
        client(num);
        break;
      case 'pay':
        sheet(
          'Завершить визит',
          `<p>${people[x.person][0]} · ${service(x.svc)}</p>${paidValue(x) ? '<div class="free">Предоплата учтена · ' + money(paidValue(x)) + '</div>' : ''}${field(paidValue(x) ? 'Доплата на месте, ₽' : 'Получено, ₽', 'sum', Math.max(0, (x.deposit?.min ?? x.quote?.min ?? s.services[x.svc][1]) - paidValue(x)), 8, 'number')}<small>Оплата попадёт в кассу за сегодня. Визит останется в истории клиента.</small>${act('paid' + num, 'Внести в кассу', 'primary')}`,
        );
        break;

      case 'original':
      case 'ref':
        attach(num, key === 'ref' ? 1 : 0);
        break;

      case 'zoom':
        portfolioShot(num);
        break;
      case 'drop':
        sheet(
          'Убрать из портфолио?',
          img(num, 'lightbox') + act('removephoto' + num, 'Убрать фото', 'danger'),
        );
        break;

      case 'editservice':
        editService(num);
        break;

      case 'selectsvc':
        selectService(num, true);
        break;
      case 'bigqr':
        showCode();
        break;
      case 'copylink':
        copyBooking();
        break;
      case 'again':
        s.sel = s.order.includes(num) ? num : s.order[0];
        s.chosen = true;
        go('book');
        selectService(s.sel);
        break;
      case 'continuebook': {
        if (s.tags[owner] === 4) {
          note('Для записи свяжитесь с мастером');
          break;
        }
        if (!s.chosen || !s.order.includes(s.sel)) break;
        if (!s.amount && !previewMode) return note('Предоплата пока не настроена. Напишите мастеру.');
        if (!free(s.day, s.sel).length) s.day = daysAll.find((d) => free(d, s.sel).length) ?? 0;
        if (reserved()) {
          go('transfer');
          note('У вас уже есть бронь на время перевода');
          break;
        }
        delete s.target;
        go('times');
        break;
      }
      case 'findnext': {
        const next =
          daysAll.find((i) => i > s.day && free(i, s.sel).length) ??
          daysAll.find((i) => free(i, s.sel).length);
        if (next == null) {
          note('Нет доступных окон. Напишите мастеру.');
          break;
        }
        s.day = next;
        draw(false, true);
        break;
      }
      case 'periodChoice':
        s.period = [1, 3, 7, 30][num];
        s.slide = 0;
        draw(false, true);
        break;
      case 'looknext': {
        const list = $('.lookbook');
        list.scrollTo({
          left:
            list.scrollLeft + list.clientWidth >= list.scrollWidth - 3
              ? 0
              : list.scrollLeft + list.clientWidth * 0.71,
          behavior: reduced() ? 'instant' : 'smooth',
        });
        break;
      }
      case 'topart':
        body.scrollTo({ top: 0, behavior: reduced() ? 'instant' : 'smooth' });
        break;
      case 'theme':
        if (withPic(num) && !s.gallery.length && !s.background) {
          note('Сначала добавьте работу в портфолио');
          break;
        }
        theme(num);
        draw(false, true);
        animatePart(
          $('.sample .art'),
          [
            { opacity: 0.64, scale: '.975' },
            { opacity: 1, scale: '1' },
          ],
          260,
        );
        break;
      case 'postpic':
      case 'usepic':
        s.pic = num;
        if (!withPic(s.theme)) theme(3);
        if (key === 'postpic') {
          s.from = 'portfolio';
          s.section = 0;
          s.start = 0;
          go('poster');
        } else draw(false, true);
        break;
      case 'preview': {
        const native = !!telegram?.shareMessage && telegram.isVersionAtLeast?.('8.0');
        sheet(
          'Поделиться карточкой',
          paper() +
            (native ? act('sharecard', I('send', 18) + ' Поделиться в Telegram', 'primary wide') : '') +
            act('getcard', I('bot', 18) + ' Получить в чате бота', native ? 'wide' : 'primary wide') +
            '<small>' +
            (native
              ? 'Выберите чат или канал в Telegram либо получите карточку у бота и перешлите её сами.'
              : 'Бот пришлёт карточку только вам. Её можно переслать в любой чат или канал.') +
            '</small>' +
            (raw.channel?.id
              ? '<h3>Канал · ' +
                esc(raw.channel.title) +
                '</h3><small>В пост попадут обложка и расписание в подписи.</small>' +
                (raw.channel.sync
                  ? switcher('auto', 'Автообновление при изменении графика')
                  : '<small>Автообновление на паузе</small>') +
                act('senddemo', s.post ? 'Обновить пост в канале' : 'Опубликовать в канале', 'wide')
              : ''),
        );
        showPaper();
        break;
      }
      case 'add':
        sheet(
          'Добавить время',
          `<label>${datesFull[s.day]} · по Москве<input type="time" value="13:15" id="ns-time" required step="60"></label><small>Можно указать любую минуту.</small>${act('insert', 'Добавить', 'primary')}`,
        );
        break;
      case 'insert': {
        const t = $('#ns-time').value;
        if (!t) return error('Укажите часы и минуты.');
        if (s.day === 0 && mins(t) <= nowMinutes()) return error('Выберите более позднее время.');
        const old = daySlots(s.day).find((y) => y.t === t);
        if (old && !old.closed) return error('Это время уже есть в графике.');
        const conflict = overlaps({ t, d: s.day }, minLen());
        if (conflict) return error('Пересечение с визитом или перерывом в ' + conflict.t + '.');
        if (mins(t) + minLen() > 1440) return error('До конца дня недостаточно времени.');
        remember();
        if (old) old.closed = false;
        else s.slots.push({ d: s.day, t });
        draw(false, true);
        const addedEl = body.querySelector(
          `[data-go="${s.calMode ? 'toggle' + mins(t) : 'slot' + (old ? id(old) : s.slots.length - 1)}"]`,
        );
        if (addedEl) body.scrollTop = Math.max(0, addedEl.offsetTop - 380);
        note(t + ' добавлено');
        break;
      }
      case 'slot':
        sheet(
          dateLabel(x.d) + ' · ' + x.t,
          x.closed
            ? '<p>Время снова появится в расписании, если нет пересечения с визитом.</p>' +
                act('open' + num, 'Открыть снова', 'primary')
            : '<p>Время исчезнет из онлайн-записи и новых карточек. Его можно вернуть в графике.</p>' +
                (fits(x, shortest()) ? act('heat' + num, I('zap', 17) + ' Горячее окно', 'fire') : '') +
                act('hide' + num, 'Закрыть окно', 'danger'),
        );
        break;
      case 'open':
      case 'hide':
        if (key === 'open' && !possible(mins(x.t)))
          return error('Сейчас на это время нельзя записаться. Проверьте длительность и пересечения.');
        remember();
        x.closed = key === 'hide';
        draw(false, true);
        note(x.t + (x.closed ? ' закрыто' : ' открыто'));
        break;
      case 'visit':
        visit(x);
        break;
      case 'confirm':
        x.pending = false;
        draw(false, true);
        note('Запись подтверждена');
        break;
      case 'cancel':
        sheet(
          'Отменить запись?',
          `<p>${s.role ? '' : people[x.person][0] + ' · '}${dateLabel(x.d)}, ${x.t}</p><p class="soft">${paidValue(x) ? 'Предоплата ' + money(paidValue(x)) + ' уже подтверждена. Вопрос возврата решается с мастером отдельно. ' : ''}${s.role ? 'Это время снова станет доступно для записи.' : 'Выберите, что сделать с окошком после отмены. Сообщение появится в чате, если уведомления включены.'}</p>${act('release' + num, s.role ? 'Да, отменить' : 'Отменить и освободить время', 'danger')}${s.role ? '' : act('block' + num, 'Отменить и закрыть окно', 'danger')}${act('close', 'Оставить запись')}`,
        );
        break;

      case 'move':
        moving = num;
        choices('to', x.svc, x);
        break;
      case 'to':
        sheet(
          'Перенести запись?',
          `<p>${people[s.slots[moving].person][0]} · ${dateLabel(x.d)} в ${x.t}</p><p>Цена останется прежней. Что сделать с прежним временем?</p>${act('return' + num, 'Перенести и освободить', 'primary')}${act('lock' + num, 'Перенести и закрыть')}`,
        );
        break;

      case 'person':
        client(num);
        break;
      case 'new':
        sheet('Новая запись', personList('who'));
        break;
      case 'who':
        who = num;
        sheet(
          'Услуга для ' + people[who][0].split(' ')[0],
          s.order.map((i) => row('manual' + i, service(i), duration(i) + ' · ' + price(i))).join(''),
        );
        break;
      case 'manual':
        svc = num;
        choices('assign', svc);
        break;
      case 'assign':
        sheet(
          'Новая запись',
          `<h3>${people[who][0]}</h3><p>${service(svc)} · ${quote(x, svc).price}</p><p>${dateLabel(x.d)} · ${x.t}</p>${act('finish' + num, 'Записать', 'primary')}`,
        );
        break;

      case 'del':
        sheet(
          'Удалить отзыв?',
          `<p>${reviews[num][2]}</p><small>Отзыв исчезнет из профиля и расчёта рейтинга. Визит сохранится.</small>${act('remove' + num, 'Удалить отзыв', 'danger')}${act('close', 'Оставить')}`,
        );
        break;
    }
  }
  root.addEventListener('click', (e) => {
    const target = e.target.closest('[data-go]');
    if (loading) return;
    if (e.target === layer) {
      close();
      return;
    }
    if (!target || loading || expire()) return;
    if (Date.now() < ignoreUntil && target.closest('[data-event],[data-hotid]')) return;
    pulse();
    task(() => operate(target.dataset.go));
  });
  root.addEventListener('input', (e) => {
    const el = e.target;
    if (el.id === 'ns-mailsilent') {
      mail.silent = el.checked;
      return;
    }
    if (el.id === 'ns-maillink') {
      mail.link = el.value;
      return;
    }
    if (el.dataset.range) {
      s[el.dataset.range] = +el.value;
      changePose();
      save();
      return;
    }
    if (el.dataset.notice != null) {
      s.notices[s.role][+el.dataset.notice] = el.checked;
      savePrefs();
      return;
    }
    if (el.dataset.announcements) {
      s.announcements = el.checked;
      savePrefs();
      return;
    }
    if (el.id === 'ns-mailtitle' || el.id === 'ns-mailbody') {
      mail[el.id === 'ns-mailtitle' ? 'title' : 'body'] = el.value;
      $('#ns-mailcount').textContent = mail.body.length + ' / 1500';
      return;
    }
    if (el.dataset.cashreminder) {
      s.cashReminder = el.checked;
      savePrefs();
      return;
    }
    if (el.dataset.quiet) {
      s.quiet[s.role] = el.checked;
      savePrefs();
      return;
    }
    if (el.id === 'ns-hot') {
      hotEdit.v = Number(el.value);
      $('.heatpreview .hotflag').textContent = hotLabel(hotEdit);
      $('.heatfoot [role=alert]').textContent = '';
    }
    if (el.id === 'ns-customhot') {
      hotEdit.color = el.value;
      $('.heatpreview .hotbtn').style.background = el.value;
    }
    if (el.id === 'ns-comment') words = el.value;
    if (el.id === 'ns-search') {
      $('#ns-list').innerHTML =
        people
          .map((p, i) =>
            filtered(p, i) &&
            [p[0], p[2], p[3].replaceAll(' ', '')]
              .join(' ')
              .toLowerCase()
              .includes(el.value.trim().toLowerCase())
              ? personRow(p, i, 'person')
              : '',
          )
          .join('') || '<p>Клиенты не найдены</p>';
      icons();
    }
    if (el.id === 'ns-about') $('#ns-count').textContent = el.value.length + ' / 2000 · Видно клиентам';
    if (
      ['ns-title', 'ns-contact', 'ns-subtitle', 'ns-ink', 'ns-gold', 'ns-bg', 'ns-shade', 'ns-crop'].includes(
        el.id,
      )
    ) {
      const key = el.id.slice(3);
      s[key] = key === 'shade' || key === 'crop' ? Number(el.value) : el.value;
      if (key === 'shade') $('#ns-dimlabel').textContent = 'Тень · ' + s.shade + '%';
      if (key === 'crop') $('#ns-croplabel').textContent = 'Кадр · ' + s.crop + '%';

      showPaper();
      save();
    }
    if (el.dataset.flag) {
      s[el.dataset.flag] = el.checked;
      if (el.dataset.flag === 'auto' && s.page === 'channel')
        task(async () => {
          await api('auto', { enabled: s.auto });
          await refresh();
          draw(false, true);
        });
      if (el.dataset.flag === 'hotOnly') draw(false, true);
      else if (s.page === 'poster') showPaper();
      paint();
    }
    if (el.dataset.option) {
      s[el.dataset.option] = +el.value;
      showPaper();
      save();
    }
  });
  root.addEventListener('change', (e) => {
    const el = e.target;
    if (el.dataset.match) {
      const n = +el.dataset.match;
      task(async () => {
        const selected = Number(el.value);
        el.disabled = true;
        try {
          await api('photo', { id: imageIds[n], service: serviceIds[selected] ?? null });
          s.matches[n] = selected;
          draw(false, true);
          portfolioShot(n);
        } catch (e) {
          el.value = String(matchSvc(n) ?? -1);
          throw e;
        } finally {
          el.disabled = false;
        }
        note('Привязка сохранена');
      });
      return;
    }
    if (el.type !== 'file') return;
    const files = [...el.files].filter(
      (f) => ['image/png', 'image/webp', 'image/jpeg'].includes(f.type) && f.size <= 10485760,
    );
    if (el.id === 'ns-feedback-file') {
      if (!files.length) {
        el.value = '';
        clearReviewImage();
        $('#ns-photo-draft').hidden = true;
        return note('Выберите JPG, PNG или WebP до 10 МБ');
      }
      clearReviewImage();
      reviewImage = URL.createObjectURL(files[0]);
      $('#ns-photo-draft img').src = reviewImage;
      $('#ns-photo-draft').hidden = false;
      return;
    }
    if (!files.length) {
      const msg = 'Выберите JPG, PNG или WebP до 10 МБ';
      if (layer.firstChild) error(msg);
      else note(msg);
      return;
    }
    if (el.id === 'ns-background') {
      s.pic = register(URL.createObjectURL(files[0]));
      s.background = s.pic;
      if (!withPic(s.theme)) theme(3);
      s.zoom = 100;
      s.left = 50;
      s.crop = 50;
      draw(false, true);
      note('Фото только для карточки');
      return;
    }
    if (el.id === 'ns-wish') {
      for (const file of files.slice(0, 5 - draft.length)) {
        const i = register(URL.createObjectURL(file));
        fileMap.set(i, file);
        draft.push(i);
      }
      draw(false, true);
      return;
    }
    task(async () => {
      if (el.id === 'ns-upload') {
        const service = serviceIds[Number(val('photo-category'))] ?? null;
        for (const file of files)
          await api('upload', { data: await readFile(file), kind: 'portfolio', service });
        await refresh();
        draw(false, true);
        note('Добавлено фото · ' + files.length);
      } else {
        const id = s.slots[+el.dataset.visit].appointment;
        await api('upload', {
          data: await readFile(files[0]),
          kind: 'file',
          type: ['before', 'ref', 'after'][+el.dataset.kind],
          id,
        });
        await refresh();
        visit(s.slots.find((w) => w.appointment === id));
      }
    });
  });
  window.addEventListener('resize', () => {
    if (s.page === 'book' && s.chosen && !layer.firstChild) requestAnimationFrame(revealSelectedService);
    if (s.page === 'poster') {
      showPaper();
      showLooks();
    }
  });
  document.fonts.ready.then(() => {
    if (s.page === 'poster') {
      showPaper();
      showLooks();
    }
  });
  root.addEventListener('keydown', (e) => {
    if (!layer.firstChild) return;
    if (e.key === 'Escape' && !loading) close();
    if (e.key === 'Tab') {
      const fields = [...layer.querySelectorAll('button:not(:disabled),input,select,textarea')],
        first = fields[0],
        last = fields.at(-1);
      if (e.shiftKey && e.target === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && e.target === last) {
        e.preventDefault();
        first.focus();
      }
    }
  });
  function paint() {
    app.style.setProperty('--blue', s.skin ? skins[s.skin][1] : preset.accent);
    app.style.setProperty('--r', (s.radius || preset.radius) + 'px');
    app.classList.toggle('still', !s.motion);
    paintSeason();
    app.style.setProperty('--panel', skins[s.skin][2]);
    const floor = skins[s.skin][3];
    app.style.setProperty('--floor', floor);
    document.documentElement.style.setProperty('--studio-floor', floor);
    document.documentElement.style.setProperty('--studio-accent', skins[s.skin][1]);
    if (document.querySelector('meta[name="theme-color"]').content !== floor) {
      document.querySelector('meta[name="theme-color"]').content = floor;
      if (telegram?.isVersionAtLeast?.('6.9')) telegram.setHeaderColor?.(floor);
      if (telegram?.isVersionAtLeast?.('6.1')) telegram.setBackgroundColor?.(floor);
    }
  }
  task(boot);
  setInterval(() => {
    if (liveReady && !loading) tick();
  }, 1000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && s.page === 'broadcast' && !s.role) mailUpdate();
    if (
      !document.hidden &&
      liveReady &&
      !layer.firstChild &&
      ['home', 'calendar', 'mine', 'times', 'deposits', 'cash'].includes(s.page)
    )
      task(async () => {
        await refresh();
        draw(false, true);
      });
  });
})();
