import { deliver } from './broadcast.ts';
import { channelJob, connect } from './channel.ts';
import { studio } from './studio.ts';
import { button, local, prefs, push, result, setting } from './common.ts';
import { BOT_TOKEN, MASTER_CHAT_ID, TG, corsHeaders, json, sameSecret, supabase, tg, validateMasterInitData } from './telegram.ts';
import {
  approvePayment, bookingApi, cancelBooking, confirmAttendance, expireHolds, formatMoscow,
  paymentSettings, remindTomorrow, reserveBooking, retryPaymentNotices, sendPaymentMessage, sendVisitReminder,
  publishReview, requestReview, reviewEligibility, reviewPhoto, submitPayment,
} from './booking.ts';

const WEBHOOK_SECRET = Deno.env.get('TELEGRAM_WEBHOOK_SECRET');
const CRON_SECRET = Deno.env.get('NAILSPACE_CRON_SECRET');

const PHOTO_CAPTIONS: Record<string, string> = {
  before: '📷 Исходник ногтей клиента',
  ref: '📸 Референс (как хочет сделать)',
};

async function activeServices() {
  const rows = await result(supabase.from('services')
    .select('id,name,price_min,price_max').eq('is_active',true).order('sort_order').order('created_at'));
  return rows.map((s: {id:string;name:string;price_min:number;price_max:number|null}) => ({
    id: s.id, name: s.name, price: s.price_min, key: s.id.replaceAll('-', '').slice(0,20),
    label: s.name + ' · ' + s.price_min + (s.price_max && s.price_max !== s.price_min ? '–' + s.price_max : '') + ' ₽',
  }));
}

async function serviceKeyboard(prefix:string) {
  return (await activeServices()).map((s: {label:string;key:string}) => [{text:s.label, callback_data:prefix+s.key}]);
}

const SLOT_TIMES = ['09:00', '09:30', '10:00', '10:30', '11:00', '11:30', '12:00', '12:30', '13:00', '13:30', '14:00', '14:30', '15:00', '15:30', '16:00', '16:30', '17:00', '17:30', '18:00', '18:30', '19:00', '19:30', '20:00'];

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  const url = new URL(req.url);
  if (req.method === 'GET' && url.searchParams.has('review_photo')) {
    return await reviewPhoto(url.searchParams.get('review_photo') || '');
  }
  if (req.method === 'GET' && ['setup_commands', 'check_webhook'].some(key => url.searchParams.has(key))
    && !sameSecret(CRON_SECRET, req.headers.get('x-cron-secret'))) {
    return json({ error: 'Unauthorized' }, 401);
  }

  // ================= КРОН (каждые 30 мин) =================
  if (req.method === 'GET' && url.searchParams.has('check_reminders')) {
    if (!sameSecret(CRON_SECRET, req.headers.get('x-cron-secret'))) {
      return json({ error: 'Unauthorized' }, 401);
    }
    try {
      const scheduled = await Promise.allSettled([expireHolds(), remindTomorrow(), retryPaymentNotices()]);
      if (Deno.env.get('NAILSPACE_CHANNEL_SYNC') === 'true') {
        await channelJob().catch(() => console.error('Channel refresh failed'));
      }
      for (const result of scheduled) if (result.status === 'rejected') console.error('Scheduled booking task failed', result.reason);
      // --- 1. Утренний дайджест: полный список записей на сегодня (в 09:xx по МСК, один раз) ---
      const mskNow = new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Moscow' }));
      const mskHour = mskNow.getHours();
      const mskMinute = mskNow.getMinutes();
      const mskDay = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' });

      if (mskHour === 9 && mskMinute < 30) {
        const { data: already } = await supabase.from('bot_digest_log').select('day').eq('day', mskDay).maybeSingle();
        if (!already) {
          const fromIso = mskDay + 'T00:00:00+03:00';
          const toIso = mskDay + 'T23:59:59+03:00';
          const { data: list } = await supabase.from('appointments')
            .select('id, client_name, phone, contact, service, status, slots!inner ( slot_time )')
            .in('status', ['new', 'confirmed'])
            .gte('slots.slot_time', fromIso)
            .lte('slots.slot_time', toIso)
            .order('slot_time', { foreignTable: 'slots', ascending: true });

          let text = `☀️ Доброе утро! Записи на сегодня (${mskDay}):\n`;
          const keyboard: any[] = [];
          if (!list || list.length === 0) {
            text += '\n📭 Записей на сегодня нет.';
          } else {
            list.forEach((a: any, i: number) => {
              const slotTime = slotTimeValue(a.slots);
              const t = new Date(slotTime).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' });
              text += `\n${i + 1}. ${t} — ${a.client_name} | ${a.phone}\n   ✨ ${a.service}`;
              keyboard.push([{ text: reminderCardLabel(slotTime, a.client_name), callback_data: `view_${a.id}` }]);
              keyboard.push([
                { text: '✅ Подтвердить', callback_data: `confirm_${a.id}` },
                { text: '❌ Отменить', callback_data: `cancel_${a.id}` },
              ]);
            });
            text += `\n\nВсего записей: ${list.length}`;
          }
          await tg('sendMessage', {
            chat_id: MASTER_CHAT_ID,
            text,
            ...(keyboard.length ? { reply_markup: { inline_keyboard: keyboard } } : {}),
          });
          await supabase.from('bot_digest_log').insert({ day: mskDay });
        }
      }

      // --- 2. Ближайшие записи в течение часа: полные данные + фото ---
      const nowIso = new Date().toISOString();
      const in60Iso = new Date(Date.now() + 1440 * 60000).toISOString();
      const { data: nearestList } = await supabase.from('appointments')
        .select('id, slot_id, client_name, phone, contact, service, comment, price, status, chat_id, reminder_sent, ns_master_reminded, slots!inner ( slot_time )')
        .in('status', ['new', 'confirmed'])
        .or('reminder_sent.eq.false,ns_master_reminded.eq.false')
        .gte('slots.slot_time', nowIso)
        .lte('slots.slot_time', in60Iso)
        .order('slot_time', { foreignTable: 'slots', ascending: true });

      if (nearestList) {
        const ownerPrefs=await prefs(MASTER_CHAT_ID);
        for (const nearest of nearestList) {
          const eta=(Date.parse(slotTimeValue(nearest.slots))-Date.now())/60000;
          const quiet=mskHour<9||mskHour>=22;
          if (!nearest.ns_master_reminded && eta<=(ownerPrefs.lead||60) && ownerPrefs.on?.[3]!==false && !(ownerPrefs.quiet && quiet)) {
            const claim=await result(supabase.from('appointments').update({ns_master_reminded:true}).eq('id',nearest.id)
              .eq('slot_id',nearest.slot_id).eq('ns_master_reminded',false).in('status',['new','confirmed']).select('id'));
            if(claim.length)await sendCardWithPhotos(MASTER_CHAT_ID,nearest.id);
          }
          if(!nearest.chat_id||nearest.reminder_sent)continue;
          const options=await prefs(nearest.chat_id);
          if(eta>(options.lead||60)||options.on?.[3]===false||(options.quiet&&quiet))continue;
          const { data: claimedReminder } = await supabase
            .from('appointments')
            .update({ reminder_sent: true })
            .eq('id', nearest.id)
            .eq('slot_id',nearest.slot_id).in('status',['new','confirmed'])
            .eq('reminder_sent', false)
            .select('id');
          if (!claimedReminder || claimedReminder.length === 0) continue;

          if(!await sendVisitReminder(nearest,'hour',Math.ceil(eta)))await supabase.from('appointments')
            .update({reminder_sent:false}).eq('id',nearest.id).eq('slot_id',nearest.slot_id);
        }
      }

      // Запрашиваем отзыв после визита, если его ещё не просили при закрытии в кассе.
      const { data: forReview } = await supabase.from('appointments')
        .select('id, chat_id, slots!inner(slot_time)').in('status', ['confirmed', 'completed'])
        .is('review_requested_at', null).is('review_rating', null).not('chat_id', 'is', null)
        .gte('slots.slot_time', new Date(Date.now() - 7 * 86_400_000).toISOString())
        .lte('slots.slot_time', new Date(Date.now() - 3 * 3_600_000).toISOString())
        .order('slots(slot_time)', { ascending: false }).limit(25);
      for (const app of forReview || []) await sendReviewRequest(app.id, app.chat_id);

      await deliver().catch(() => console.error('Broadcast worker failed'));
      return json({ success: true });
    } catch (err: any) {
      return json({ error: err.message }, 500);
    }
  }

  // ================= НАСТРОЙКА КОМАНД БОТА =================
  if (req.method === 'GET' && url.searchParams.has('setup_commands')) {
    try {
      // Для всех пользователей (клиентов) — пустой список команд (скрываем команды BotFather)
      await tg('setMyCommands', {
        commands: [],
        scope: { type: 'all_private_chats' }
      });

      // Настройка главной кнопки меню "Записаться"
      await tg('setChatMenuButton', {
        menu_button: {
          type: 'web_app',
          text: 'Записаться',
          web_app: { url: 'https://yarikbold.github.io/NailSpace/miniapp/' }
        }
      });
      await tg('setChatMenuButton', {
        chat_id: Number(MASTER_CHAT_ID),
        menu_button: {
          type: 'web_app',
          text: 'Кабинет мастера',
          web_app: { url: 'https://yarikbold.github.io/NailSpace/miniapp/?screen=master' }
        }
      });

      // Для мастера — полный набор команд
      await tg('setMyCommands', {
        commands: [
          { command: 'start', description: 'Перезапустить бот' },
          { command: 'payments', description: 'Предоплаты на проверке' },
          { command: 'journal', description: 'Ближайшие записи' },
          { command: 'journal_all', description: 'Все заказы (ближайшие + завершённые)' },
          { command: 'slots', description: 'Управление окошками' },
          { command: 'slots_week', description: 'Добавить окошки на неделю' },
          { command: 'cashbox_day', description: 'Касса за день' },
          { command: 'cashbox_week', description: 'Касса за неделю' },
          { command: 'cashbox_month', description: 'Касса за месяц' },
          { command: 'cashbox_all', description: 'Касса за всё время' },
        ],
        scope: { type: 'chat', chat_id: Number(MASTER_CHAT_ID) }
      });

      return json({ success: true, message: 'Commands configured: empty for clients, full for master' });
    } catch (err: any) {
      return json({ error: err.message }, 500);
    }
  }

  // ================= DEBUG WEBHOOK =================
  if (req.method === 'GET' && url.searchParams.has('check_webhook')) {
    try {
      const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/getWebhookInfo`);
      const data = await res.json();
      return json(data);
    } catch (err: any) {
      return json({ error: err.message }, 500);
    }
  }

  // ================= POST =================
  if (req.method === 'POST') {
    try {
      const update = await req.json();
      if (!update || typeof update !== 'object') return json({ error: 'Invalid request' }, 400);
      if (update.action) {
        if(update.action==='studio')return await studio(update);
        const bookingResponse = await bookingApi(update);
        if (bookingResponse) return bookingResponse;
      } else if (!sameSecret(WEBHOOK_SECRET, req.headers.get('x-telegram-bot-api-secret-token'))) {
        return json({ error: 'Unauthorized' }, 401);
      }

      // ---- Кабинет мастера: проверка Telegram Web App initData ----
      if (update.action === 'master_profile') {
        if (!await validateMasterInitData(update.initData)) return json({ error: 'Unauthorized' }, 401);
        const kind = update.kind;
        if (kind === 'get') {
          const [profile, services, photos] = await Promise.all([
            supabase.from('master_profile').select('*').eq('id', 1).single(),
            supabase.from('services').select('*').eq('is_active', true).order('sort_order'),
            supabase.from('portfolio_photos').select('*').order('sort_order'),
          ]);
          const error = profile.error || services.error || photos.error;
          if (error) return json({ error: error.message }, 500);
          return json({ profile: profile.data, services: services.data, photos: photos.data });
        }
        let result;
        if (kind === 'description') {
          if (typeof update.description !== 'string' || update.description.length > 2000) return json({ error: 'Описание должно быть до 2000 символов' }, 400);
          result = await supabase.from('master_profile').update({ description: update.description.trim() }).eq('id', 1);
        } else if (kind === 'add_service') {
          const name = String(update.name || '').trim();
          const min = Number(update.price_min), max = Number(update.price_max), duration = Number(update.duration_hours);
          if (!name || name.length > 150 || !Number.isInteger(min) || !Number.isInteger(max) || min < 0 || max < min || !Number.isFinite(duration) || duration <= 0 || duration > 24) return json({ error: 'Проверьте название, цены и длительность услуги' }, 400);
          const { data: last } = await supabase.from('services').select('sort_order').order('sort_order', { ascending: false }).limit(1);
          result = await supabase.from('services').insert({ name, price_min: min, price_max: max, duration_hours: duration, sort_order: (last?.[0]?.sort_order || 0) + 1 });
        } else if (kind === 'remove_service') {
          result = await supabase.from('services').update({ is_active: false }).eq('id', update.id);
        } else if (kind === 'reorder_services') {
          if (!Array.isArray(update.order) || update.order.length > 50 || update.order.some((id: unknown) => typeof id !== 'string')) return json({ error: 'Некорректный порядок услуг' }, 400);
          const updates = update.order.map((id: string, index: number) => supabase.from('services').update({ sort_order: index }).eq('id', id).eq('is_active', true));
          const results = await Promise.all(updates);
          const failed = results.find(item => item.error);
          if (failed?.error) return json({ error: failed.error.message }, 500);
          return json({ success: true });
        } else if (kind === 'photo_upload') {
          const extensions: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
          if (!extensions[update.mime]) return json({ error: 'Поддерживаются JPG, PNG и WebP' }, 400);
          const path = 'portfolio/' + crypto.randomUUID() + '.' + extensions[update.mime];
          const { data, error } = await supabase.storage.from('photos').createSignedUploadUrl(path);
          if (error) return json({ error: error.message }, 500);
          return json({ path, token: data.token });
        } else if (kind === 'add_photo') {
          if (!/^portfolio\/[0-9a-f-]+\.(jpg|png|webp)$/.test(update.path || '')) return json({ error: 'Invalid image path' }, 400);
          const { data: url } = supabase.storage.from('photos').getPublicUrl(update.path);
          const { data: last } = await supabase.from('portfolio_photos').select('sort_order').order('sort_order', { ascending: false }).limit(1);
          result = await supabase.from('portfolio_photos').insert({ file_url: url.publicUrl, sort_order: (last?.[0]?.sort_order || 0) + 1 });
        } else if (kind === 'remove_photo') {
          result = await supabase.from('portfolio_photos').delete().eq('id', update.id);
        } else return json({ error: 'Invalid profile action' }, 400);
        if (result.error) return json({ error: result.error.message }, 500);
        return json({ success: true });
      }
      if (update.action === 'master_list') {
        const userId = await validateMasterInitData(update.initData);
        if (!userId) return json({ error: 'Unauthorized' }, 401);
        const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' }) + 'T00:00:00+03:00';
        const query = supabase.from('appointments')
          .select('id, client_name, phone, contact, service, price, status, comment, prepayment_amount, payment_submitted_at, attendance_confirmed_at, slots!inner(slot_time)');
        const { data, error } = await (update.kind === 'payments'
          ? query.eq('status', 'payment_review')
          : query.in('status', ['new', 'confirmed']).gte('slots.slot_time', today))
          .order('slots(slot_time)')
          .limit(50);
        if (error) return json({ error: error.message }, 500);
        return json({ appointments: data || [] });
      }

      if (update.action === 'master_slots') {
        if (!await validateMasterInitData(update.initData)) return json({ error: 'Unauthorized' }, 401);
        if (update.kind === 'list') {
          const from = new Date().toISOString();
          const { data, error } = await supabase.from('slots')
            .select('id, slot_time, status')
            .eq('status', 'available')
            .gte('slot_time', from)
            .order('slot_time', { ascending: true })
            .limit(1000);
          if (error) return json({ error: error.message }, 500);
          return json({ slots: data || [] });
        }
        if (update.kind === 'add') {
          const timeParts = String(update.time || '').match(/^(\d{2}):(\d{2})$/);
          const validTime = Boolean(timeParts && Number(timeParts[1]) <= 23 && Number(timeParts[2]) <= 59);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(update.date || '') || !validTime) {
            return json({ error: 'Выберите дату и время из списка' }, 400);
          }
          const slotTime = new Date(`${update.date}T${update.time}:00+03:00`);
          if (Number.isNaN(slotTime.getTime()) || slotTime.getTime() <= Date.now()) return json({ error: 'Нельзя добавить прошедшее окно' }, 400);
          const iso = slotTime.toISOString();
          const { data: existing, error: findError } = await supabase.from('slots').select('id, status').eq('slot_time', iso).maybeSingle();
          if (findError) return json({ error: findError.message }, 500);
          if (existing?.status === 'available') return json({ success: true, alreadyExists: true });
          if (existing) return json({ error: 'Это время уже занято' }, 409);
          const { error } = await supabase.from('slots').insert({ slot_time: iso, status: 'available' });
          if (error) return json({ error: error.message }, 500);
          return json({ success: true });
        }
        return json({ error: 'Invalid slots action' }, 400);
      }

      if (update.action === 'master_cash') {
        if (!await validateMasterInitData(update.initData)) return json({ error: 'Unauthorized' }, 401);
        const { data, error } = await supabase.from('appointments')
          .select('id, client_name, service, price, completed_at')
          .eq('status', 'completed').order('completed_at', { ascending: false }).limit(200);
        if (error) return json({ error: error.message }, 500);
        const rows = data || [];
        return json({ total: rows.reduce((sum, row) => sum + Number(row.price || 0), 0), rows });
      }

      if (update.action === 'master_detail') {
        if (!await validateMasterInitData(update.initData)) return json({ error: 'Unauthorized' }, 401);
        const { data, error } = await supabase.from('appointments')
          .select('id, client_name, phone, contact, service, price, status, comment, prepayment_amount, payment_submitted_at, attendance_confirmed_at, slots!inner(slot_time)')
          .eq('id', update.appointmentId).single();
        if (error || !data) return json({ error: 'Appointment not found' }, 404);
        const { data: photos } = await supabase.from('appointment_photos').select('kind, file_id').eq('appointment_id', update.appointmentId);
        return json({ appointment: { ...data, photos: photos || [] } });
      }

      if (update.action === 'master_photo') {
        if (!await validateMasterInitData(update.initData) || typeof update.fileId !== 'string' || update.fileId.length < 5) return new Response('Unauthorized', { status: 401, headers: corsHeaders });
        const fileInfo = await tg('getFile', { file_id: update.fileId });
        const filePath = fileInfo?.result?.file_path;
        if (!filePath) return new Response('Photo not found', { status: 404, headers: corsHeaders });
        const image = await fetch(`https://api.telegram.org/file/bot${BOT_TOKEN}/${filePath}`);
        if (!image.ok) return new Response('Photo unavailable', { status: 404, headers: corsHeaders });
        return new Response(image.body, { headers: { ...corsHeaders, 'Content-Type': image.headers.get('content-type') || 'image/jpeg', 'Cache-Control': 'private, max-age=300' } });
      }

      if (update.action === 'master_add_photo') {
        if (!await validateMasterInitData(update.initData)) return json({ error: 'Unauthorized' }, 401);
        if (!update.appointmentId || !['before', 'ref'].includes(update.kind) || !/^https:\/\//.test(update.url || '')) return json({ error: 'Invalid photo' }, 400);
        const { data: appointment } = await supabase.from('appointments').select('comment').eq('id', update.appointmentId).single();
        if (!appointment) return json({ error: 'Appointment not found' }, 404);
        const label = update.kind === 'before' ? 'Исходник' : 'Референс';
        const comment = String(appointment.comment || '').replace(new RegExp(`\\nФото ${label}:.*`, 'g'), '');
        await supabase.from('appointments').update({ comment: `${comment}\nФото ${label}: ${update.url}`.trim() }).eq('id', update.appointmentId);
        return json({ success: true });
      }

      if (update.action === 'master_action') {
        if (!await validateMasterInitData(update.initData)) return json({ error: 'Unauthorized' }, 401);
        const id = update.appointmentId;
        if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return json({ error: 'Запись не найдена.' }, 404);
        let changed;
        switch (update.kind) {
          case 'approve_payment': changed = await approvePayment(id); break;
          case 'reject_payment': changed = await cancelBooking(id, undefined, true); break;
          case 'confirm': changed = await confirmBooking(id); break;
          case 'cancel': changed = await cancelBooking(id); break;
          case 'cash': {
            const amount = Number(update.amount);
            if (!Number.isFinite(amount) || amount < 0) return json({ error: 'Проверьте сумму.' }, 400);
            changed = await completeBooking(id, amount);
            break;
          }
          default: return json({ error: 'Invalid action' }, 400);
        }
        return changed ? json({ success: true }) : json({ error: 'Запись уже обработана или действие недоступно.' }, 409);
      }
      if (update.action) return json({ error: 'Unknown action' }, 400);
      if (String(update.message?.chat?.id) === MASTER_CHAT_ID && update.message?.forward_origin?.type === 'channel' && update.message?.caption==='/connect') {
        const channel=update.message.forward_origin.chat;
        const outcome=await connect(String(channel.id)).then(()=> 'Канал «'+channel.title+'» подключён.').catch(()=> 'Не удалось подключить канал. Проверьте права бота.');
        await tg('sendMessage',{chat_id:MASTER_CHAT_ID,text:outcome});
        return json({success:true});
      }

      // ---- Фото от мастера (когда функция ждёт фото) ----
      if (update.message?.photo) {
        const chatId = String(update.message.chat.id);
        const isMaster = chatId === String(MASTER_CHAT_ID);
        
        // Фото для отзыва (клиент)
        const { data: pendRev } = await supabase.from('bot_pending_review')
          .select('appointment_id, rating, step').eq('chat_id', chatId).maybeSingle();
        if (pendRev?.step === 'photo' && !isMaster) {
          const reviewId = pendRev.appointment_id;
          const fileId = update.message.photo.at(-1).file_id;
          await finishBotReview(chatId, reviewId, pendRev.rating, fileId);
          return json({ success: true });
        }

        const { data: pend } = await supabase.from('bot_pending_photo')
          .select('appointment_id, kind').eq('chat_id', chatId).maybeSingle();

        if (pend) {
          const fileId = update.message.photo[update.message.photo.length - 1].file_id;
          // заменяем фото этого типа, если оно уже было
          await supabase.from('appointment_photos')
            .delete().eq('appointment_id', pend.appointment_id).eq('kind', pend.kind);
          await supabase.from('appointment_photos')
            .insert({ appointment_id: pend.appointment_id, kind: pend.kind, file_id: fileId });

          if (!isMaster) {
            if (pend.kind === 'before') {
               await supabase.from('bot_pending_photo').update({ kind: 'ref' }).eq('chat_id', chatId);
               await tg('sendMessage', { 
                   chat_id: chatId, 
                   text: 'Принято! 👌\nТеперь можешь прислать фото-референс (дизайн, который хочешь сделать).\n\n📸 *Пришли фото* или нажми пропустить.',
                   parse_mode: 'Markdown',
                   reply_markup: { inline_keyboard: [[{ text: '⏭ Пропустить', callback_data: `cphoto_skip_ref_${pend.appointment_id}` }]] }
               });
            } else {
               await supabase.from('bot_pending_photo').delete().eq('chat_id', chatId);
               await tg('sendMessage', { chat_id: chatId, text: 'Супер! Все фото сохранены. До встречи! 👋' });
               await tg('sendMessage', { chat_id: MASTER_CHAT_ID, text: `🖼 Клиент добавил фото к записи!` });
            }
          } else {
            await supabase.from('bot_pending_photo').delete().eq('chat_id', chatId);
            await tg('sendMessage', {
              chat_id: chatId,
              text: `✅ ${PHOTO_CAPTIONS[pend.kind] || pend.kind} — сохранено!\nОткрываю карточку записи…`,
            });
            await sendCardWithPhotos(chatId, pend.appointment_id);
          }
        }
        return json({ success: true });
      }

      // ---- Текст: команды, ввод суммы, отмена ожидания фото ----
      if (update.message?.text) {
        const chatId = String(update.message.chat.id);
        const isMaster = chatId === String(MASTER_CHAT_ID);
        const cmd = update.message.text.trim().toLowerCase().split('@')[0];
        const start=update.message.text.trim().match(/^\/start(?:@\w+)?(?:\s+(\S+))?$/i);
        const invite=start?.[1]?.match(/^ref_([0-9a-f-]{36})$/);
        if (start && !isMaster && update.message.chat.type === 'private') {
          await supabase.from('ns_clients').upsert({id:chatId}, {onConflict:'id', ignoreDuplicates:true});
        }
        if (!isMaster && invite && update.message.chat.type==='private'){
          const valid=await result(supabase.rpc('ns_invite',{p_id:chatId,p_code:invite[1]}));
          await tg('sendMessage',{chat_id:chatId,text:valid?'🎁 Приглашение принято! Подтверди свой номер до первого визита. После оплаты мастер проверит бонус.':'Приглашение недоступно для этого аккаунта. Записаться можно в обычном порядке.'});
        }
        if (!isMaster && update.message.chat.type==='private' && (cmd==='/phone'||start?.[1]==='phone'||invite)){
          await tg('sendMessage',{chat_id:chatId,text:'Телефон нужен для проверки приглашений. Поделись только своим контактом.',reply_markup:{keyboard:[[{text:'Подтвердить мой номер',request_contact:true}]],one_time_keyboard:true,resize_keyboard:true}});
          return json({success:true});
        }

        if (!isMaster) {
           try {
         // Ввод текста (в т.ч. текстовый отзыв)
         const { data: pendRev } = await supabase.from('bot_pending_review')
           .select('appointment_id, step').eq('chat_id', chatId).maybeSingle();
         if (pendRev?.step === 'text' && !cmd.startsWith('/') && await reviewEligibility(pendRev.appointment_id, chatId)) {
            await supabase.from('appointments').update({ review_text: update.message.text.trim().slice(0, 1200) }).eq('id', pendRev.appointment_id)
              .eq('chat_id', chatId).is('review_published_at', null);
            await supabase.from('bot_pending_review').update({ step: 'photo' }).eq('chat_id', chatId);
            await tg('sendMessage', {
               chat_id: chatId,
               text: `Спасибо за комментарий! 📝\n\nПришли фото, чтобы опубликовать отзыв с фото, или нажми «Опубликовать без фото».`,
               reply_markup: { inline_keyboard: [[{ text: 'Опубликовать без фото', callback_data: `creview_skip_photo_${pendRev.appointment_id}` }]] }
            });
            return json({ success: true });
         }

             // Клиентский режим
             const { data: pendBook } = await supabase.from('bot_pending_booking').select('*').eq('chat_id', chatId).maybeSingle();
             if (pendBook?.step === 'name' && !cmd.startsWith('/')) {
               const name = update.message.text.trim();
               await supabase.from('bot_pending_booking').update({ client_name: name, step: 'phone' }).eq('chat_id', chatId);
               await tg('sendMessage', {
                 chat_id: chatId,
                 text: `Отлично, ${name}! Теперь поделись своим номером телефона для связи (нажми кнопку ниже):`,
                 reply_markup: { keyboard: [[{ text: '📱 Поделиться контактом', request_contact: true }]], resize_keyboard: true, one_time_keyboard: true },
               });
             } else {
               const { data: pastApps } = await supabase.from('appointments').select('id').eq('chat_id', chatId).limit(1);
               const hasPast = pastApps && pastApps.length > 0;
               const kb: any[] = [
                 [{ text: '📅 Записаться', web_app: { url: 'https://yarikbold.github.io/NailSpace/miniapp/' } }],
                 [button('Мои записи','my_bookings'),button('Моя карта','rewards')],
                 [button('Уведомления','alerts')]
               ];
               await tg('sendMessage', {
                 chat_id: chatId,
                 parse_mode:'HTML',text: '<b>✦ NailSpace · онлайн-запись</b>\n\n'+(hasPast?'Рады видеть тебя снова!':'Добро пожаловать!')+' Выбери услугу или понравившийся дизайн.\n\n<blockquote>Время визита, статус предоплаты и напоминания будут здесь.</blockquote>',
                 reply_markup: { inline_keyboard: kb },
               });
             }
             return json({ success: true });
           } catch (err: any) {
             await tg('sendMessage', { chat_id: MASTER_CHAT_ID, text: `⚠️ Ошибка у клиента ${chatId}:\n${err.message}` });
             return json({ success: true });
           }
        }

        // Ввод нового контакта (режим редактирования)
        const { data: pendEdit } = await supabase.from('bot_pending_edit')
          .select('appointment_id, field').eq('chat_id', chatId).maybeSingle();
        if (pendEdit?.field === 'contact') {
          const newContact = update.message.text.trim();
          await supabase.from('appointments').update({ contact: newContact }).eq('id', pendEdit.appointment_id);
          await supabase.from('bot_pending_edit').delete().eq('chat_id', chatId);
          await tg('sendMessage', { chat_id: chatId, text: `✅ Контакт обновлён → ${newContact}` });
          await sendCardWithPhotos(chatId, pendEdit.appointment_id);
          return json({ success: true });
        }

        // Ввод итоговой суммы для кассы
        const { data: pendCash } = await supabase.from('bot_pending_cash')
          .select('appointment_id').eq('chat_id', chatId).maybeSingle();

        if (pendCash?.appointment_id) {
          const numMatch = update.message.text.replaceAll(',', '.').match(/\d+(?:\.\d{1,2})?/);
          if (!numMatch) {
            await tg('sendMessage', { chat_id: chatId, text: '⚠️ Пришли сумму числом, например: 750' });
            return json({ success: true });
          }
          const amountStr = numMatch[0];
          const card = await buildCard(pendCash.appointment_id);
          if (!card) {
            await supabase.from('bot_pending_cash').delete().eq('chat_id', chatId);
            return json({ success: true });
          }
          await tg('sendMessage', {
            chat_id: chatId,
            text: `💰 *Подтверди занесение в кассу*\n\n${card.text}\n\n💵 К оплате: *${amountStr} ₽*`,
            parse_mode: 'Markdown',
            reply_markup: { inline_keyboard: [[
              { text: `✅ Внести ${amountStr} ₽`, callback_data: `cashok_${pendCash.appointment_id}_${amountStr}` },
              { text: '❌ Отмена', callback_data: 'cashno' },
            ]] },
          });
          return json({ success: true });
        }

        if (start || cmd === '/help') {
          await tg('sendMessage', {
            chat_id: chatId,
            parse_mode:'HTML',text:'<b>✦ NailSpace · кабинет мастера</b>\n\n<blockquote>/journal · ближайшие визиты\n/payments · переводы на проверке\n/slots · свободное время\n/cashbox_day · касса за день</blockquote>',
            reply_markup:{inline_keyboard:[[button('Открыть кабинет','master')],[button('График','calendar'),button('Предоплаты','deposits')],[button('Касса','cash'),button('Канал','channel')],[button('Рассылка клиентам','broadcast')],[button('Настроить уведомления','alerts')]]},
          });
          return json({ success: true });
        }

        if (cmd === '/payments') {
          const { data, error } = await supabase.from('appointments')
            .select('id, client_name, prepayment_amount, slots!inner(slot_time)').eq('status', 'payment_review')
            .order('slots(slot_time)').limit(25);
          if (error) throw error;
          await tg('sendMessage', { chat_id: chatId, text: data.length ? 'Предоплаты на проверке' : 'Предоплат на проверке пока нет.',
            reply_markup: { inline_keyboard: data.map(row => [{
              text: `${formatMoscow(slotTimeValue(row.slots))} · ${row.client_name} · ${row.prepayment_amount} ₽`,
              callback_data: `view_${row.id}`,
            }]) },
          });
          return json({ success: true });
        }

        if (cmd === '/journal') {
          const j = await buildJournal();
          const payload: any = { chat_id: chatId, text: j.text, parse_mode: 'Markdown' };
          if (j.keyboard) payload.reply_markup = { inline_keyboard: j.keyboard };
          await tg('sendMessage', payload);
          return json({ success: true });
        }

        if (cmd === '/journal_all') {
          const m = await buildAllMenu();
          await tg('sendMessage', {
            chat_id: chatId, text: m.text, parse_mode: 'Markdown',
            reply_markup: { inline_keyboard: m.keyboard },
          });
          return json({ success: true });
        }

        if (cmd.startsWith('/cashbox')) {
          const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' });
          let fromIso: string | null = null;
          let title = 'ЗА ВСЁ ВРЕМЯ';
          if (cmd === '/cashbox_day')   { fromIso = day + 'T00:00:00+03:00'; title = 'СЕГОДНЯ'; }
          if (cmd === '/cashbox_week')  { fromIso = new Date(Date.now() - 7 * 86400000).toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' }) + 'T00:00:00+03:00'; title = 'ЗА 7 ДНЕЙ'; }
          if (cmd === '/cashbox_month') { fromIso = day.slice(0, 7) + '-01T00:00:00+03:00'; title = 'ЗА МЕСЯЦ'; }

          let q = supabase.from('appointments')
            .select('client_name, service, price, completed_at')
            .eq('status', 'completed');
          if (fromIso) q = q.gte('completed_at', fromIso);
          const { data: rows } = await q.order('completed_at', { ascending: false });

          const list = rows || [];
          const total = list.reduce((s, a) => s + Number(a.price || 0), 0);
          let text = `💰 *КАССА — ${title}*\nВыполнено заказов: *${list.length}*\nИтого: *${total} ₽*`;
          list.slice(0, 30).forEach(a => {
            text += `\n• ${a.completed_at ? new Date(a.completed_at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' }) : '—'} — ${a.client_name} — ${a.price} ₽`;
          });
          if (list.length > 30) text += `\n…и ещё ${list.length - 30}`;
          await tg('sendMessage', { chat_id: chatId, text: text, parse_mode: 'Markdown' });
          return json({ success: true });
        }

        if (cmd === '/slots') {
          const g = buildSlotsGrid();
          await tg('sendMessage', { chat_id: chatId, text: g.text, parse_mode: 'Markdown', reply_markup: { inline_keyboard: g.keyboard } });
          return json({ success: true });
        }

        if (cmd === '/slots_week') {
          await tg('sendMessage', {
            chat_id: chatId,
            text: `⚡ *Выбери интервал для создания окошек на 7 дней:*\n(Создаются с 9:00 до 20:00, существующие пропускаются)`,
            parse_mode: 'Markdown',
            reply_markup: { inline_keyboard: [
              [{ text: '1 час (9:00, 10:00...)', callback_data: 'sweek_60' }],
              [{ text: '1.5 часа (9:00, 10:30...)', callback_data: 'sweek_90' }],
              [{ text: '2 часа (10:00, 12:00...)', callback_data: 'sweek_120' }],
              [{ text: '❌ Отмена', callback_data: 'sweek_no' }]
            ] },
          });
          return json({ success: true });
        }

        // Мастер в режиме «жду фото», но прислал текст (не команду)
        const { data: pendPhoto } = await supabase.from('bot_pending_photo')
          .select('kind').eq('chat_id', chatId).maybeSingle();
        if (pendPhoto) {
          await tg('sendMessage', {
            chat_id: chatId,
            text: `📷 Жду фото! Пришли снимок (или нажми «❌ Отмена» в сообщении с запросом).`,
          });
          return json({ success: true });
        }
      }

      // ---- Контакт ----
      if (update.message?.contact) {
        const chatId = String(update.message.chat.id);
        const contact = update.message.contact;
        const phone = contact.phone_number;
        if(String(contact.user_id)===chatId&&update.message.chat.type==='private'){
          const digits=String(phone).replace(/\D/g,'').slice(-10);
          if(digits.length===10){
            const {error}=await supabase.from('ns_clients').upsert({id:chatId,phone:digits});
            await tg('sendMessage',{chat_id:chatId,text:error?'Номер уже используется или не прошёл проверку. Напиши мастеру.':'✓ Телефон подтверждён',reply_markup:{remove_keyboard:true}});
            if(!error)await tg('sendMessage',{chat_id:chatId,text:'NailSpace · онлайн-запись',reply_markup:{inline_keyboard:[[button('Выбрать услугу','book')]]}});
          }
        }

        const { data: pendBook } = await supabase.from('bot_pending_booking').select('*').eq('chat_id', chatId).maybeSingle();
        if (pendBook?.step === 'phone' && String(contact.user_id) === chatId) {
          await finishChatBooking(chatId, pendBook, phone, update.message.from?.username);
        }
        return json({ success: true });
      }

      // ---- Кнопки ----
      if (update.callback_query) {
        const cb = update.callback_query;
        if (!cb.message || typeof cb.data !== 'string' || cb.from.id !== cb.message.chat.id) return json({ success: true });
        const chatId = cb.message.chat.id;
        const messageId = cb.message.message_id;
        const isMaster = String(chatId) === String(MASTER_CHAT_ID);

        if (cb.data.startsWith('pay_sent_')) {
          const id = cb.data.slice('pay_sent_'.length);
          const submitted = await submitPayment(id, String(chatId));
          await answerCallbackQuery(cb.id, submitted ? 'Отправлено мастеру на проверку.' : 'Резерв истёк или запись уже обработана.');
          if (submitted) await updatePaymentPrompt(cb, '💳 Мастер проверяет предоплату. Подтверждение придёт сюда.',
            [[{ text: 'Отменить запись', callback_data: `cbook_cancel_${id}` }]]);
          return json({ success: true });
        }
        if (cb.data.startsWith('cbook_cancel_')) {
          const canceled = await cancelBooking(cb.data.slice('cbook_cancel_'.length), String(chatId));
          await answerCallbackQuery(cb.id, canceled ? 'Запись отменена.' : 'Запись уже закрыта.');
          if (canceled) await updatePaymentPrompt(cb, 'Запись отменена. Окошко снова свободно.', []);
          return json({ success: true });
        }
        if (cb.data.startsWith('attend_')) {
          const [, id, version] = cb.data.split('_');
          const confirmed = await confirmAttendance(id, String(chatId), version);
          await answerCallbackQuery(cb.id, confirmed ? 'Спасибо, до встречи!' : 'Запись уже недоступна.');
          if (confirmed) await tg('editMessageReplyMarkup', { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } });
          return json({ success: true });
        }

        // ===== Клиентские кнопки =====
        if (!isMaster) {
           if (cb.data === 'cbook_start') {
             await answerCallbackQuery(cb.id, '');
             const kb = await serviceKeyboard('cbook_svc_');
             await editMessageText(chatId, messageId, '✨ *Выбери услугу:*', kb);
             return json({ success: true });
           }
           if (cb.data === 'cbook_repeat') {
             await answerCallbackQuery(cb.id, '');
             const { data: past } = await supabase.from('appointments').select('client_name, phone').eq('chat_id', String(chatId)).order('created_at', { ascending: false }).limit(1);
             if (past && past.length > 0) {
                // Вместо прямого выбора дня, сохраняем данные и кидаем на выбор услуги
                await supabase.from('bot_pending_booking').upsert({ chat_id: String(chatId), client_name: past[0].client_name, step: 'repeat_svc' });
                const kb = await serviceKeyboard('cbook_svc_');
                await editMessageText(chatId, messageId, '🔄 *Повторная запись*\n\n✨ *Выбери услугу:*', kb);
             } else {
                const kb = await serviceKeyboard('cbook_svc_');
                await editMessageText(chatId, messageId, '✨ *Выбери услугу:*', kb);
             }
             return json({ success: true });
           }
           if (cb.data.startsWith('cbook_svc_')) {
             const key = cb.data.slice('cbook_svc_'.length);
             const svc = (await activeServices()).find((v:{key:string})=>v.key===key);
             if (!svc) {
               await answerCallbackQuery(cb.id, 'Прайс обновился. Выберите услугу заново.');
               await editMessageText(chatId, messageId, 'Услуги', await serviceKeyboard('cbook_svc_'));
               return json({success:true});
             }
             await result(supabase.from('bot_pending_booking').upsert({chat_id:String(chatId),service_id:svc.id}));
             await answerCallbackQuery(cb.id, '');
             const days = await buildClientDays();
             await editMessageText(chatId, messageId, days.text, days.keyboard);
             return json({ success: true });
           }
           if (cb.data === 'cbook_days') {
             await answerCallbackQuery(cb.id, '');
             const days = await buildClientDays();
             await editMessageText(chatId, messageId, days.text, days.keyboard);
             return json({ success: true });
           }
           if (cb.data.startsWith('cbook_day_')) {
             const day = cb.data.split('_')[2];
             await answerCallbackQuery(cb.id, '');
             const slots = await buildClientSlots(day);
             await editMessageText(chatId, messageId, slots.text, slots.keyboard);
             return json({ success: true });
           }
           if (cb.data.startsWith('cbook_time_')) {
             const slotId = cb.data.split('_')[2];
             const { data: pend } = await supabase.from('bot_pending_booking').select('*').eq('chat_id', String(chatId)).maybeSingle();
             
             if (pend?.step === 'repeat_svc' || pend?.step === 'repeat_day') {
               const { data: past } = await supabase.from('appointments').select('phone').eq('chat_id', String(chatId))
                 .neq('phone', 'Telegram').order('created_at', { ascending: false }).limit(1);
               if (past?.length) {
                 await answerCallbackQuery(cb.id, '');
                 await finishChatBooking(String(chatId), { ...pend, slot_id: slotId }, past[0].phone, cb.from.username);
                 return json({ success: true });
               }
             }

             await supabase.from('bot_pending_booking').update({ slot_id: slotId, step: 'name' }).eq('chat_id', String(chatId));
             await answerCallbackQuery(cb.id, '');
             await tg('sendMessage', {
               chat_id: chatId,
               text: '👤 Напиши свое Имя и Фамилию в чат 👇',
             });
             return json({ success: true });
           }
           if (cb.data === 'cbook_my') {
             await answerCallbackQuery(cb.id, '');
             await tg('sendMessage', {
               chat_id: chatId,
               text: 'Пожалуйста, используй новую кнопку «📋 Мои записи» в главном меню бота (/start), чтобы открыть список записей.'
             });
             return json({ success: true });
           }
           if (cb.data === 'cbook_menu') {
             await answerCallbackQuery(cb.id, '');
             const { data: pastApps } = await supabase.from('appointments').select('id').eq('chat_id', String(chatId)).limit(1);
             const hasPast = pastApps && pastApps.length > 0;
             const kb = [
               [{ text: '📅 Записаться', callback_data: 'cbook_start' }],
               [{ text: '📋 Мои записи', callback_data: 'cbook_my' }]
             ];
             if (hasPast) kb.push([{ text: '🔄 Повторная запись', callback_data: 'cbook_repeat' }]);
             await editMessageText(chatId, messageId, '👋 Главное меню:\nЗдесь ты можешь записаться на маникюр или посмотреть свои активные записи.', kb);
             return json({ success: true });
           }
           const parts = cb.data.split('_');
           const action = parts[0];
           
           if (action === 'cphoto') {
              if (parts[1] === 'skip') {
                  const kind = parts[2];
                  const appId = parts[3];
                  if (kind === 'before') {
                      await supabase.from('bot_pending_photo').update({ kind: 'ref' }).eq('chat_id', String(chatId));
                      await editMessageText(chatId, messageId, 'Пропущено. \nТеперь можешь прислать фото-референс (дизайн, который хочешь сделать).\n\n📸 *Пришли фото* или нажми пропустить.', [[{ text: '⏭ Пропустить', callback_data: `cphoto_skip_ref_${appId}` }]]);
                  } else {
                      await supabase.from('bot_pending_photo').delete().eq('chat_id', String(chatId));
                      await editMessageText(chatId, messageId, 'Все фото пропущены. До встречи! 👋', []);
                  }
                  await answerCallbackQuery(cb.id, '');
                  return json({ success: true });
              }
           }
           if (action === 'creview') {
             const sub = parts[1]; // star or skip
             if (sub === 'star') {
                const rating = Number(parts[2]);
                const appId = parts[3];
                if (!Number.isInteger(rating) || rating < 1 || rating > 5 || !await reviewEligibility(appId, String(chatId))) {
                  await answerCallbackQuery(cb.id, 'Отзыв уже опубликован или пока недоступен.');
                  return json({ success: true });
                }
                await supabase.from('bot_pending_review').upsert({ chat_id: String(chatId), appointment_id: appId, rating: rating, step: 'text' });
                await editMessageText(chatId, messageId, `⭐️ Спасибо за оценку (${rating}/5)!\n\nЕсли хочешь, напиши текстовый отзыв (просто отправь текст сообщением) или нажми пропустить:`, [[{ text: '⏭ Пропустить', callback_data: `creview_skip_text_${appId}` }]]);
                await answerCallbackQuery(cb.id, '');
                return json({ success: true });
             }
             if (sub === 'skip') {
                const step = parts[2];
                const appId = parts[3];
                const { data: pending } = await supabase.from('bot_pending_review').select('rating')
                  .eq('chat_id', String(chatId)).eq('appointment_id', appId).eq('step', step).maybeSingle();
                if (!pending) {
                  await answerCallbackQuery(cb.id, 'Этот шаг уже закрыт.');
                  return json({ success: true });
                }
                if (step === 'text') {
                   await supabase.from('bot_pending_review').update({ step: 'photo' }).eq('chat_id', String(chatId));
                   await editMessageText(chatId, messageId, 'Пропущено.\n\nПришли фото, чтобы опубликовать отзыв с фото, или нажми «Опубликовать без фото».', [[{ text: 'Опубликовать без фото', callback_data: `creview_skip_photo_${appId}` }]]);
                } else if (step === 'photo') {
                   await finishBotReview(String(chatId), appId, pending.rating);
                   await tg('editMessageReplyMarkup', { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } });
                }
                await answerCallbackQuery(cb.id, '');
                return json({ success: true });
             }
           }
           
           return json({ success: true });
        }

        // ===== Мастер =====
        // Навигация
        if (cb.data === 'back_journal') {
          await answerCallbackQuery(cb.id, '');
          const j = await buildJournal();
          await editMessageText(chatId, messageId, j.text, j.keyboard);
          return json({ success: true });
        }
        if (cb.data === 'all_journal') {
          await answerCallbackQuery(cb.id, '');
          const m = await buildAllMenu();
          await editMessageText(chatId, messageId, m.text, m.keyboard);
          return json({ success: true });
        }
        if (cb.data === 'upcoming_list') {
          await answerCallbackQuery(cb.id, '');
          const j = await buildJournal();
          await editMessageText(chatId, messageId, j.text, j.keyboard);
          return json({ success: true });
        }
        if (cb.data === 'completed_list') {
          await answerCallbackQuery(cb.id, '');
          const c = await buildCompleted();
          await editMessageText(chatId, messageId, c.text, c.keyboard);
          return json({ success: true });
        }
        if (cb.data === 'cashno') {
          await supabase.from('bot_pending_cash').delete().eq('chat_id', String(chatId));
          await answerCallbackQuery(cb.id, 'Отменено');
          return json({ success: true });
        }
        if (cb.data === 'photono') {
          await supabase.from('bot_pending_photo').delete().eq('chat_id', String(chatId));
          await answerCallbackQuery(cb.id, 'Отменено');
          return json({ success: true });
        }
        if (cb.data === 'editno') {
          await supabase.from('bot_pending_edit').delete().eq('chat_id', String(chatId));
          await answerCallbackQuery(cb.id, 'Отменено');
          return json({ success: true });
        }

        // ===== Управление слотами =====
        if (cb.data === 'sb') {
          await answerCallbackQuery(cb.id, '');
          const g = buildSlotsGrid();
          await editMessageText(chatId, messageId, g.text, g.keyboard);
          return json({ success: true });
        }
        if (cb.data.startsWith('sd_')) {
          const day = cb.data.slice(3);
          await answerCallbackQuery(cb.id, '');
          const h = await buildSlotHours(day);
          await editMessageText(chatId, messageId, h.text, h.keyboard);
          return json({ success: true });
        }
        if (cb.data.startsWith('st_')) {
          const [, day, timeStr,desired] = cb.data.split('_');
          const slotTime = `${day}T${timeStr}:00+03:00`;
          if(Date.parse(slotTime)<=Date.now()||!['open','close'].includes(desired)){
            await answerCallbackQuery(cb.id,'Откройте свежий график через /slots');return json({success:true});
          }
          const { data: ex } = await supabase.from('slots').select('id, status').eq('slot_time', slotTime).maybeSingle();
          if (ex) {
            if (ex.status === 'booked') {
              await answerCallbackQuery(cb.id, '🔒 Окошко занято — нельзя убрать');
            } else {
              const { data: removed } = await supabase.from('slots').update({status:desired==='open'?'available':'closed'}).eq('id', ex.id).neq('status', 'booked').select('id').maybeSingle();
              if (!removed) { await answerCallbackQuery(cb.id, 'Окошко уже занято'); return json({ success: true }); }
              await answerCallbackQuery(cb.id,timeStr+(desired==='open'?' открыто':' закрыто'));
            }
          } else {
            if(desired==='open')await result(supabase.from('slots').insert({ slot_time: slotTime, status: 'available' }));
            await answerCallbackQuery(cb.id,timeStr+(desired==='open'?' открыто':' закрыто'));
          }
          const h = await buildSlotHours(day);
          await editMessageText(chatId, messageId, h.text, h.keyboard);
          return json({ success: true });
        }
        if (cb.data.startsWith('sweek_')) {
          const intervalStr = cb.data.split('_')[1];
          if (intervalStr === 'no') {
            await answerCallbackQuery(cb.id, 'Отменено');
            await editMessageText(chatId, messageId, '❌ Отменено', []);
            return json({ success: true });
          }

          const intervalMins = Number(intervalStr);
          if ([60, 90, 120].includes(intervalMins)) {
            const hoursAndMins: {h: number, m: number}[] = [];
            let currentMins = 9 * 60; // 9:00
            const endMins = 20 * 60; // 20:00
            
            while (currentMins <= endMins) {
              const h = Math.floor(currentMins / 60);
              const m = currentMins % 60;
              hoursAndMins.push({ h, m });
              currentMins += intervalMins;
            }
            
            const mskToday = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' });
            const inserts: any[] = [];
            for (let i = 0; i < 7; i++) {
              const d = new Date(mskToday + 'T12:00:00+03:00');
              d.setDate(d.getDate() + i);
              const ds = d.toISOString().slice(0, 10);
              for (const time of hoursAndMins) {
                inserts.push({ slot_time: `${ds}T${String(time.h).padStart(2, '0')}:${String(time.m).padStart(2, '0')}:00+03:00`, status: 'available' });
              }
            }
            
            const { data: existing } = await supabase.from('slots').select('slot_time').in('slot_time', inserts.map(s => s.slot_time));
            const existSet = new Set((existing || []).map(s => s.slot_time));
            const newSlots = inserts.filter(s => !existSet.has(s.slot_time));
            if (newSlots.length) await supabase.from('slots').insert(newSlots);
            await answerCallbackQuery(cb.id, `✅ Создано ${newSlots.length} окошек`);
            const lbl = intervalMins === 60 ? '1 час' : intervalMins === 90 ? '1.5 часа' : '2 часа';
            await editMessageText(chatId, messageId, `✅ Создано *${newSlots.length}* окошек на 7 дней\nИнтервал: ${lbl}\n(пропущено ${inserts.length - newSlots.length} существующих)`, []);
            return json({ success: true });
          }
        }

        // ===== Редактирование записи =====
        if (cb.data === 'etb') {
          const { data: pe } = await supabase.from('bot_pending_edit').select('appointment_id').eq('chat_id', String(chatId)).maybeSingle();
          await supabase.from('bot_pending_edit').delete().eq('chat_id', String(chatId));
          if (pe) {
            const menu = await buildEditMenu(pe.appointment_id);
            if (menu) await editMessageText(chatId, messageId, menu.text, menu.keyboard);
          }
          await answerCallbackQuery(cb.id, '');
          return json({ success: true });
        }

        // Действия
        const parts = cb.data.split('_');
        const action = parts[0];
        const appointmentId = parts[1];
        if (!appointmentId) return json({ success: true });

        // Меню редактирования
        if (action === 'payok' || action === 'payno') {
          const result = action === 'payok' ? await approvePayment(appointmentId) : await cancelBooking(appointmentId, undefined, true);
          await answerCallbackQuery(cb.id, result ? (action === 'payok' ? 'Оплата подтверждена' : 'Окошко открыто') : 'Заявка уже обработана.');
          const card = await buildCard(appointmentId);
          if (card) await editMessageText(chatId, messageId, card.text, card.keyboard);
          return json({ success: true });
        }

        if (action === 'edit') {
          await answerCallbackQuery(cb.id, '');
          const menu = await buildEditMenu(appointmentId);
          if (menu) await editMessageText(chatId, messageId, menu.text, menu.keyboard);
          return json({ success: true });
        }

        // Смена времени: показать дни
        if (action === 'et') {
          await supabase.from('bot_pending_edit').upsert({ chat_id: String(chatId), appointment_id: appointmentId, field: 'time' });
          await answerCallbackQuery(cb.id, '');
          const days = await buildEditTimeDays();
          await editMessageText(chatId, messageId, days.text, days.keyboard);
          return json({ success: true });
        }
        // Смена времени: показать слоты дня
        if (action === 'etd') {
          const day = parts[1];
          await answerCallbackQuery(cb.id, '');
          const slots = await buildEditTimeSlots(day);
          await editMessageText(chatId, messageId, slots.text, slots.keyboard);
          return json({ success: true });
        }
        // Смена времени: подтвердить
        if (action === 'ets') {
          const newSlotId = parts[1];
          const { data: pe } = await supabase.from('bot_pending_edit').select('appointment_id').eq('chat_id', String(chatId)).maybeSingle();
          if (!pe) { await answerCallbackQuery(cb.id, 'Ошибка: нет контекста'); return json({ success: true }); }
          const { data: moved, error } = await supabase.rpc('nailspace_move_booking', {
            p_id: pe.appointment_id, p_slot_id: newSlotId, p_chat_id: null,
          });
          if (error) throw error;
          if (!moved) {
            await answerCallbackQuery(cb.id, 'Это окошко уже занято или запись закрыта.');
            return json({ success: true });
          }
          await supabase.from('bot_pending_edit').delete().eq('chat_id', String(chatId));
          await answerCallbackQuery(cb.id, '✅ Время изменено');
          const card = await buildCard(pe.appointment_id);
          if (card) await editMessageText(chatId, messageId, card.text, card.keyboard);
          return json({ success: true });
        }

        // Смена услуги: показать список
        if (action === 'es') {
          await answerCallbackQuery(cb.id, '');
          const kb = await serviceKeyboard('esk_'+appointmentId+'_');
          kb.push([{ text: '⬅ Назад', callback_data: `edit_${appointmentId}` }]);
          await editMessageText(chatId, messageId, '✨ *Выбери новую услугу:*', kb);
          return json({ success: true });
        }
        // Смена услуги: подтвердить
        if (action === 'esk') {
          const svc = (await activeServices()).find((v:{key:string})=>v.key===parts[2]);
          if (!svc) { await answerCallbackQuery(cb.id, 'Ошибка'); return json({ success: true }); }
          await supabase.from('appointments').update({ service: svc.name + ` (Стоимость: ${svc.price} ₽)`, price: svc.price }).eq('id', appointmentId);
          await answerCallbackQuery(cb.id, `✅ Услуга → ${svc.name}`);
          const card = await buildCard(appointmentId);
          if (card) await editMessageText(chatId, messageId, card.text, card.keyboard);
          return json({ success: true });
        }

        // Смена контакта: ждём текст
        if (action === 'ec') {
          await supabase.from('bot_pending_edit').upsert({ chat_id: String(chatId), appointment_id: appointmentId, field: 'contact' });
          await answerCallbackQuery(cb.id, '');
          await tg('sendMessage', {
            chat_id: chatId,
            text: '👤 Напиши новый контакт клиента (например: Телеграм — @username)',
            reply_markup: { inline_keyboard: [[{ text: '❌ Отмена', callback_data: 'editno' }]] },
          });
          return json({ success: true });
        }

        if (action === 'view') {
          await answerCallbackQuery(cb.id, '');
          const card = await buildCard(appointmentId);
          if (!card) return json({ success: true });
          await sendCardWithPhotos(chatId, appointmentId);
          await deleteMessage(chatId, messageId);
          return json({ success: true });
        }

        if (action === 'cash') {
          await supabase.from('bot_pending_cash')
            .upsert({ chat_id: String(chatId), appointment_id: appointmentId });
          const card = await buildCard(appointmentId);
          await tg('sendMessage', {
            chat_id: chatId,
            text: `💵 *Введи итоговую сумму* для записи:\n${card ? card.text : ''}\n\nПришли число, например: 750`,
            parse_mode: 'Markdown',
            reply_markup: { inline_keyboard: [[{ text: '❌ Отмена', callback_data: 'cashno' }]] },
          });
          return json({ success: true });
        }

        if (action === 'cashok') {
          const amount = Number(parts[2]);
          if (!Number.isFinite(amount) || amount < 0 || !await completeBooking(appointmentId, amount)) {
            await answerCallbackQuery(cb.id, 'Запись уже обработана или ожидает оплату.');
            return json({ success: true });
          }

          await supabase.from('bot_pending_cash').delete().eq('chat_id', String(chatId));
          await answerCallbackQuery(cb.id, `Внесено в кассу: ${amount} ₽ 💰`);
          const m = await buildAllMenu();
          await editMessageText(chatId, messageId, m.text, m.keyboard);
          return json({ success: true });
        }

        // Запрос фото: исходник / референс
        if (action === 'photo') {
          const kind = parts[1] === 'ref' ? 'ref' : 'before';
          const photoApptId = parts.slice(2).join('_');
          await answerCallbackQuery(cb.id, '');
          await supabase.from('bot_pending_photo').upsert({
            chat_id: String(chatId), appointment_id: photoApptId, kind: kind,
          });
          await tg('sendMessage', {
            chat_id: chatId,
            text: `📷 Пришли фото «${PHOTO_CAPTIONS[kind]}».\nЕсли фото этого типа уже есть — оно заменится.`,
            reply_markup: { inline_keyboard: [[{ text: '❌ Отмена', callback_data: 'photono' }]] },
          });
          return json({ success: true });
        }

        // Удалить фото конкретного типа
        if (action === 'delphoto') {
          const delKind = parts[1] === 'ref' ? 'ref' : 'before';
          const delPhotoApptId = parts.slice(2).join('_');
          await supabase.from('appointment_photos')
            .delete().eq('appointment_id', delPhotoApptId).eq('kind', delKind);
          await answerCallbackQuery(cb.id, 'Фото удалено 🗑');
          const card = await buildCard(delPhotoApptId);
          if (card) await editMessageText(chatId, messageId, card.text, card.keyboard);
          return json({ success: true });
        }

        if (action === 'confirm') {
          const changed = await confirmBooking(appointmentId);
          await answerCallbackQuery(cb.id, changed ? 'Запись подтверждена ✅' : 'Запись уже обработана.');
          const card = await buildCard(appointmentId);
          if (card) await editMessageText(chatId, messageId, card.text, card.keyboard);
          return json({ success: true });
        }

        if (action === 'cancel') {
          const canceled = await cancelBooking(appointmentId);
          await answerCallbackQuery(cb.id, canceled ? 'Запись отменена ❌' : 'Запись уже закрыта.');
          const card = await buildCard(appointmentId);
          if (card) await editMessageText(chatId, messageId, card.text, card.keyboard);
          return json({ success: true });
        }

        if (action === 'delete') {
          const { data: app, error } = await supabase.rpc('nailspace_delete_booking', { p_id: appointmentId });
          if (error) throw error;
          await answerCallbackQuery(cb.id, app?.id ? 'Запись удалена 🗑' : 'Запись уже удалена.');
          if (app?.status === 'completed') {
            const c = await buildCompleted();
            await editMessageText(chatId, messageId, c.text, c.keyboard);
          } else {
            const j = await buildJournal();
            await editMessageText(chatId, messageId, j.text, j.keyboard);
          }
          return json({ success: true });
        }

        return json({ success: true });
      }

      return json({ success: true });
    } catch (err: any) {
      return json({ error: err.message }, 500);
    }
  }

  return new Response('Method Not Allowed', { status: 405 });
});

/* ================= HELPERS ================= */

async function finishChatBooking(chatId: string, pending: { slot_id: string; service_id: string | null; client_name: string }, phone: string, username?: string) {
  const service = (await activeServices()).find((v:{id:string})=>v.id===pending.service_id);
  if (!service) {
    await tg('sendMessage',{chat_id:chatId,text:'Прайс обновился. Выберите услугу ещё раз.',reply_markup:{inline_keyboard:[[button('Выбрать услугу','book')]]}});
    return;
  }
  if (!(await setting('payment') || paymentSettings())) {
    await tg('sendMessage', { chat_id: chatId, text: 'Предоплата временно недоступна. Напиши мастеру.', reply_markup: { remove_keyboard: true } });
    return;
  }
  const booking = await reserveBooking({ slotId: pending.slot_id, chatId, phone, name: pending.client_name,
    service: service.name, price: service.price, contact: username ? '@' + username : null });
  await supabase.from('bot_pending_booking').delete().eq('chat_id', chatId);
  await tg('sendMessage', { chat_id: chatId, text: booking ? 'Контакт получен.' : 'Окошко уже занято. Нажми /start, чтобы выбрать другое.',
    reply_markup: { remove_keyboard: true } });
  if (booking) await sendPaymentMessage(chatId, booking);
}

async function updatePaymentPrompt(callback: any, text: string, keyboard: { text: string; callback_data: string }[][]) {
  const { chat, message_id, rich_message } = callback.message;
  if (rich_message) {
    await tg('editMessageText', {
      chat_id: chat.id, message_id, rich_message: { blocks: [{ type: 'paragraph', text }] },
      reply_markup: { inline_keyboard: keyboard },
    });
  } else await editMessageText(chat.id, message_id, text, keyboard);
}

async function finishBotReview(chatId: string, id: string, rating: number, photo?: string) {
  const published = await publishReview(id, chatId, rating, undefined, photo);
  await supabase.from('bot_pending_review').delete().eq('chat_id', chatId).eq('appointment_id', id);
  await tg('sendMessage', { chat_id: chatId, text: published ? 'Спасибо! Отзыв опубликован в профиле 💅' : 'Этот отзыв уже обработан.' });
}

async function sendReviewRequest(id: string, chatId: string) {
  const requestedAt = new Date().toISOString();
  const { data } = await supabase.from('appointments').update({ review_requested_at: requestedAt })
    .eq('id', id).in('status', ['completed', 'confirmed']).is('review_requested_at', null).is('review_published_at', null)
    .select('id').maybeSingle();
  if (!data) return;
  const sent = await requestReview(id, chatId).catch(() => false);
  if (!sent) await supabase.from('appointments').update({ review_requested_at: null })
    .eq('id', id).eq('review_requested_at', requestedAt);
}

async function confirmBooking(id: string) {
  const { data, error } = await supabase.from('appointments').update({ status: 'confirmed' })
    .eq('id', id).eq('status', 'new').select('chat_id').maybeSingle();
  if (error) throw error;
  if (data?.chat_id) await tg('sendMessage', { chat_id: data.chat_id, text: '✅ Мастер подтвердила твою запись. До встречи! 💅' });
  return Boolean(data);
}

async function completeBooking(id: string, amount: number) {
  const { data: existing, error: lookupError } = await supabase.from('appointments')
    .select('status, completed_at').eq('id', id).in('status', ['new', 'confirmed', 'completed']).maybeSingle();
  if (lookupError) throw lookupError;
  if (!existing) return false;
  const { data, error } = await supabase.from('appointments')
    .update({ status: 'completed', price: amount, completed_at: existing.completed_at || new Date().toISOString() })
    .eq('id', id).eq('status', existing.status).select('chat_id').maybeSingle();
  if (error) throw error;
  if (data?.chat_id) await sendReviewRequest(id, data.chat_id);
  return Boolean(data);
}

const statusRu = (s: string) =>
  ({ awaiting_payment: '💳 ждём перевод', payment_review: '💳 предоплата на проверке', new: '🆕 новая', confirmed: '✅ подтверждена', completed: '💰 в кассе', canceled: '❌ отменена' }[s] || s);

function slotTimeValue(slots: any) {
  return Array.isArray(slots) ? slots[0]?.slot_time : slots?.slot_time;
}

function reminderCardLabel(slotTime: string, clientName: string) {
  const date = new Date(slotTime).toLocaleString('ru-RU', {
    weekday: 'short', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
    timeZone: 'Europe/Moscow',
  });
  return Array.from(`🔍 ${date} — ${clientName}`).slice(0, 64).join('');
}

// Карточка записи: контакт, статусы фото, кнопки управления
async function buildCard(id: string) {
  const { data: a } = await supabase.from('appointments')
    .select('id, client_name, phone, contact, service, comment, price, status, prepayment_amount, payment_confirmed_at, attendance_confirmed_at, slots!inner ( slot_time )')
    .eq('id', id).single();
  if (!a) return null;

  const { data: photos } = await supabase.from('appointment_photos')
    .select('kind').eq('appointment_id', id);
  const hasBefore = (photos || []).some(p => p.kind === 'before');
  const hasRef = (photos || []).some(p => p.kind === 'ref');

  const time = new Date(slotTimeValue(a.slots)).toLocaleString('ru-RU', {
    weekday: 'short', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow',
  });

  const text =
    `📋 *ЗАПИСЬ*\n` +
    `📅 ${time}\n` +
    `👤 ${escapeMarkdown(a.client_name)} | 📞 ${escapeMarkdown(a.phone)}\n` +
    `🔗 Контакт: ${escapeMarkdown(a.contact || '—')}\n` +
    `✨ ${escapeMarkdown(a.service)}\n` +
    `💰 Ориентир: ${a.price} ₽\n` +
    `📝 ${escapeMarkdown(a.comment || '—')}\n` +
    `📷 Фото «исходник»: ${hasBefore ? '✅ есть' : '❌ нет'}\n` +
    `📸 Референс: ${hasRef ? '✅ есть' : '❌ нет'}\n` +
    (a.prepayment_amount === null ? '' : `💳 Предоплата: ${a.prepayment_amount} ₽${a.payment_confirmed_at ? ' · получена' : ''}\n`) +
    (a.attendance_confirmed_at ? '✅ Клиентка подтвердила визит\n' : '') +
    `Статус: ${statusRu(a.status)}`;

  const keyboard: { text: string; callback_data: string }[][] = [];
  if (a.status === 'payment_review') keyboard.push([
    { text: '✅ Подтвердить оплату', callback_data: `payok_${id}` },
    { text: '❌ Отклонить', callback_data: `payno_${id}` },
  ]);
  if (a.status === 'new') keyboard.push([{ text: '✅ Подтвердить', callback_data: `confirm_${id}` }]);
  if (a.status === 'new' || a.status === 'confirmed') {
    keyboard.push([{ text: '💰 Занести в кассу', callback_data: `cash_${id}` }]);
    keyboard.push([{ text: '✏️ Редактировать', callback_data: `edit_${id}` }]);
  }
  if (a.status === 'completed') {
    // Завершённые записи: удаление, изменение стоимости
    keyboard.push([
      { text: '🗑 Удалить запись', callback_data: `delete_${id}` },
      { text: '💰 Изменить стоимость', callback_data: `cash_${id}` },
    ]);
  } else if (a.status === 'new' || a.status === 'confirmed' || a.status === 'canceled') {
    // Активные записи: фото + отмена/удаление
    keyboard.push([
      { text: `📷 ${hasBefore ? 'Сменить' : 'Добавить'} исходник`, callback_data: `photo_before_${id}` },
      { text: `📸 ${hasRef ? 'Сменить' : 'Добавить'} референс`, callback_data: `photo_ref_${id}` },
    ]);
    const delPhotoRow: any[] = [];
    if (hasBefore) delPhotoRow.push({ text: '🗑 Удалить исходник', callback_data: `delphoto_before_${id}` });
    if (hasRef) delPhotoRow.push({ text: '🗑 Удалить референс', callback_data: `delphoto_ref_${id}` });
    if (delPhotoRow.length) keyboard.push(delPhotoRow);
    keyboard.push([
      { text: '❌ Отменить', callback_data: `cancel_${id}` },
      { text: '🗑 Удалить', callback_data: `delete_${id}` },
    ]);
  }
  keyboard.push([{
    text: a.status === 'completed' ? '⬅ К завершённым' : '⬅ К журналу',
    callback_data: a.status === 'completed' ? 'completed_list' : 'back_journal',
  }]);

  return { text, keyboard };
}

// Отправить сохранённые фото записи
async function sendPhotos(chatId: string | number, id: string) {
  const { data: photos } = await supabase.from('appointment_photos')
    .select('kind, file_id').eq('appointment_id', id);
  const items = photos || [];
  if (items.length > 1) {
    await tg('sendMediaGroup', {
      chat_id: chatId,
      media: items.map(p => ({
        type: 'photo',
        media: p.file_id,
        caption: PHOTO_CAPTIONS[p.kind] || '',
      })),
    });
    return;
  }
  for (const p of items) {
    await tg('sendPhoto', {
      chat_id: chatId,
      photo: p.file_id,
      caption: PHOTO_CAPTIONS[p.kind] || '',
    });
  }
}

function escapeMarkdown(value: unknown) {
  return String(value ?? '').replace(/([_*[\]`])/g, '\\$1');
}

// Карточка + фото одним сообщением (используется после добавления фото)
async function sendCardWithPhotos(chatId: string | number, id: string) {
  const card = await buildCard(id);
  if (!card) return;
  const { data: photos } = await supabase.from('appointment_photos')
    .select('kind, file_id').eq('appointment_id', id).order('kind');
  const items = photos || [];
  if (items.length === 0) {
    await tg('sendMessage', { chat_id: chatId, text: card.text, parse_mode: 'Markdown', reply_markup: { inline_keyboard: card.keyboard } });
    return;
  }
  if (items.length === 1) {
    await tg('sendPhoto', { chat_id: chatId, photo: items[0].file_id, caption: card.text, parse_mode: 'Markdown', reply_markup: { inline_keyboard: card.keyboard } });
    return;
  }
  const album = await tg('sendMediaGroup', {
    chat_id: chatId,
    media: items.map((photo, index) => ({
      type: 'photo', media: photo.file_id,
      caption: index === 0 ? card.text : (PHOTO_CAPTIONS[photo.kind] || ''),
      parse_mode: 'Markdown',
    })),
  });
  const firstMessageId = album?.result?.[0]?.message_id;
  if (firstMessageId) await tg('editMessageReplyMarkup', { chat_id: chatId, message_id: firstMessageId, reply_markup: { inline_keyboard: card.keyboard } });
}

// Ближайшие записи (new + confirmed)
async function buildJournal() {
  const { data: apps, error } = await supabase.from('appointments')
    .select('id, client_name, phone, service, price, status, slots!inner ( slot_time )')
    .in('status', ['new', 'confirmed'])
    .gte('slots.slot_time', new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' }) + 'T00:00:00+03:00')
    .order('slot_time', { foreignTable: 'slots', ascending: true })
    .limit(10);

  if (error) return { text: 'Ошибка БД: ' + error.message, keyboard: null };
  if (!apps || apps.length === 0) return { text: '📭 Ближайших записей нет.', keyboard: null };

  const fmt = (iso: string) => new Date(iso).toLocaleString('ru-RU', {
    weekday: 'short', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow',
  });

  const nearest = apps[0];
  const card = await buildCard(nearest.id);
  if (!card) return { text: 'Ошибка загрузки карточки', keyboard: null };

  let text = `⏱ *БЛИЖАЙШАЯ ЗАПИСЬ*\n\n` + card.text;
  
  // Мы уберём кнопку "К журналу" из карточки, так как мы УЖЕ в журнале
  const keyboard = card.keyboard.filter(row => !row.some(b => b.callback_data === 'back_journal'));

  if (apps.length > 1) {
    keyboard.push([{ text: '👇 ДРУГИЕ ЗАПИСИ:', callback_data: 'ignore' }]);
    apps.slice(1).forEach((a: any) => {
      keyboard.push([{ text: `🔍 ${fmt(slotTimeValue(a.slots))} — ${a.client_name}`, callback_data: `view_${a.id}` }]);
    });
  }
  
  keyboard.push([{ text: '📋 В главное меню', callback_data: 'all_journal' }]);

  return { text, keyboard };
}

// Меню «все заказы»
async function buildAllMenu() {
  const { count: upcoming } = await supabase.from('appointments')
    .select('id, slots!inner ( slot_time )', { count: 'exact', head: true })
    .in('status', ['new', 'confirmed'])
    .gte('slots.slot_time', new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' }) + 'T00:00:00+03:00');

  const { count: done } = await supabase.from('appointments')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'completed');

  const text = `📋 *ЖУРНАЛ ЗАПИСЕЙ*\n\n🆕 Будущих записей: *${upcoming ?? 0}*\n💰 Завершённых: *${done ?? 0}*\n\n👇 Выбери раздел`;
  const keyboard = [
    [{ text: `📅 Ближайшие (${upcoming ?? 0})`, callback_data: 'upcoming_list' }],
    [{ text: `💰 Завершённые (${done ?? 0})`, callback_data: 'completed_list' }],
  ];
  return { text, keyboard };
}

// Завершённые заказы
async function buildCompleted() {
  const { data: rows, error } = await supabase.from('appointments')
    .select('id, client_name, price, completed_at')
    .eq('status', 'completed')
    .order('completed_at', { ascending: false })
    .limit(20);

  if (error) return { text: 'Ошибка БД: ' + error.message, keyboard: null };
  if (!rows || rows.length === 0) return { text: '💰 Завершённых заказов нет.', keyboard: null };

  let text = `💰 *ЗАВЕРШЁННЫЕ ЗАКАЗЫ (${rows.length})*\n\n👇 Нажми на заказ, чтобы открыть полностью`;
  const keyboard = rows.map(r => [{
    text: `🔍 ${r.completed_at ? new Date(r.completed_at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' }) : '—'} — ${r.client_name} — ${r.price} ₽`,
    callback_data: `view_${r.id}`,
  }]);
  keyboard.push([{ text: '⬅ В общий журнал', callback_data: 'all_journal' }]);
  return { text, keyboard };
}

// ===== Управление слотами: сетка 14 дней =====
function buildSlotsGrid() {
  const keyboard: any[] = [];
  const mskToday = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' });
  for (let i = 0; i < 14; i++) {
    const d = new Date(mskToday + 'T12:00:00+03:00');
    d.setDate(d.getDate() + i);
    const ds = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', weekday: 'short' });
    if (i % 2 === 0) keyboard.push([]);
    keyboard[keyboard.length - 1].push({ text: label, callback_data: `sd_${ds}` });
  }
  return { text: '📅 *УПРАВЛЕНИЕ ОКОШКАМИ*\nВыбери день, чтобы добавить/убрать время:', keyboard };
}

// ===== Управление слотами: часы конкретного дня =====
async function buildSlotHours(day: string) {
  const fromIso = day + 'T00:00:00+03:00';
  const toIso = day + 'T23:59:59+03:00';
  const { data: slots } = await supabase.from('slots')
    .select('id, slot_time, status').gte('slot_time', fromIso).lte('slot_time', toIso).order('slot_time');
  const existing = new Map<string, any>();
  (slots || []).forEach(s => {
    const timeStr = new Date(s.slot_time).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' });
    existing.set(timeStr, s);
  });
  const keyboard: any[] = [];
  [...new Set([...SLOT_TIMES,...existing.keys()])].sort().filter(t=>Date.parse(day+'T'+t+':00+03:00')>Date.now()).slice(0,93).forEach((timeStr, i) => {
    const slot = existing.get(timeStr);
    let label = timeStr;
    if (slot?.status === 'booked') label += ' 🔒';
    else if (slot?.status === 'available') label += ' ✅';
    if (i % 3 === 0) keyboard.push([]);
    keyboard[keyboard.length - 1].push({ text: label, callback_data: `st_${day}_${timeStr}_${slot?.status==='available'?'close':'open'}` });
  });
  keyboard.push([button('Полный график и своё время','calendar')]);
  keyboard.push([{ text: '⬅ К дням', callback_data: 'sb' }]);
  const dayRu = new Date(day + 'T12:00:00+03:00').toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' });
  return { text: `📅 *${dayRu}*\n✅ свободно · 🔒 занято\nНажми на время, чтобы добавить/убрать:`, keyboard };
}

// ===== Меню редактирования записи =====
async function buildEditMenu(id: string) {
  const { data: a } = await supabase.from('appointments')
    .select('id, client_name, service, slots!inner ( slot_time )').eq('id', id).single();
  if (!a) return null;
  const time = new Date(slotTimeValue(a.slots)).toLocaleString('ru-RU', {
    weekday: 'short', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow',
  });
  return {
    text: `✏️ *ЧТО ИЗМЕНИТЬ?*\n\n📋 ${a.client_name}, ${time}\n✨ ${a.service}`,
    keyboard: [
      [{ text: '📅 Время', callback_data: `et_${id}` }, { text: '✨ Услугу', callback_data: `es_${id}` }, { text: '👤 Контакт', callback_data: `ec_${id}` }],
      [{ text: '⬅ Назад к карточке', callback_data: `view_${id}` }],
    ],
  };
}

// ===== Редактирование: дни со свободными слотами =====
async function buildEditTimeDays() {
  const now = new Date().toISOString();
  const in14 = new Date(Date.now() + 14 * 86400000).toISOString();
  const { data: slots } = await supabase.from('slots')
    .select('slot_time').eq('status', 'available').gte('slot_time', now).lte('slot_time', in14).order('slot_time');
  const days = [...new Set((slots || []).map(s =>
    new Date(s.slot_time).toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' })
  ))];
  if (!days.length) return { text: '📅 Нет свободных окошек на ближайшие 14 дней', keyboard: [[{ text: '⬅ Назад', callback_data: 'etb' }]] };
  const keyboard: any[] = [];
  days.forEach((d, i) => {
    const label = new Date(d + 'T12:00:00+03:00').toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', weekday: 'short' });
    if (i % 2 === 0) keyboard.push([]);
    keyboard[keyboard.length - 1].push({ text: label, callback_data: `etd_${d}` });
  });
  keyboard.push([{ text: '⬅ Назад', callback_data: 'etb' }]);
  return { text: '📅 *Выбери новый день:*', keyboard };
}

// ===== Редактирование: слоты конкретного дня =====
async function buildEditTimeSlots(day: string) {
  const fromIso = day + 'T00:00:00+03:00';
  const toIso = day + 'T23:59:59+03:00';
  const { data: slots } = await supabase.from('slots')
    .select('id, slot_time').eq('status', 'available').gte('slot_time', fromIso).lte('slot_time', toIso).order('slot_time');
  if (!slots || !slots.length) return { text: '📅 На этот день нет свободных окошек', keyboard: [[{ text: '⬅ Назад', callback_data: 'etb' }]] };
  const dayRu = new Date(day + 'T12:00:00+03:00').toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' });
  const keyboard: any[] = [];
  slots.forEach((s, i) => {
    const time = new Date(s.slot_time).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' });
    if (i % 3 === 0) keyboard.push([]);
    keyboard[keyboard.length - 1].push({ text: time, callback_data: `ets_${s.id}` });
  });
  keyboard.push([{ text: '⬅ Назад', callback_data: 'etb' }]);
  return { text: `📅 *${dayRu}* — свободные окошки:`, keyboard };
}

// ===== Клиент: Дни со свободными слотами =====
async function buildClientDays() {
  await expireHolds();
  const now = new Date().toISOString();
  const in14 = new Date(Date.now() + 14 * 86400000).toISOString();
  const { data: slots } = await supabase.from('slots')
    .select('slot_time').eq('status', 'available').gte('slot_time', now).lte('slot_time', in14).order('slot_time');
  const days = [...new Set((slots || []).map(s =>
    new Date(s.slot_time).toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' })
  ))];
  if (!days.length) return { text: '📅 К сожалению, свободных окошек на ближайшие 14 дней нет.', keyboard: [[{ text: '⬅ В главное меню', callback_data: 'cbook_start' }]] };
  
  const keyboard: any[] = [];
  days.forEach((d, i) => {
    const label = new Date(d + 'T12:00:00+03:00').toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', weekday: 'short' });
    if (i % 2 === 0) keyboard.push([]);
    keyboard[keyboard.length - 1].push({ text: label, callback_data: `cbook_day_${d}` });
  });
  keyboard.push([{ text: '❌ Отмена', callback_data: 'cbook_start' }]);
  return { text: '📅 *Выбери день:*', keyboard };
}

// ===== Клиент: Слоты конкретного дня =====
async function buildClientSlots(day: string) {
  await expireHolds();
  const fromIso = day + 'T00:00:00+03:00';
  const toIso = day + 'T23:59:59+03:00';
  const { data: slots } = await supabase.from('slots')
    .select('id, slot_time').eq('status', 'available').gte('slot_time', fromIso).lte('slot_time', toIso).order('slot_time');
  if (!slots || !slots.length) return { text: '📅 На этот день окошки уже разобрали', keyboard: [[{ text: '⬅ К выбору дня', callback_data: 'cbook_days' }]] };
  
  const dayRu = new Date(day + 'T12:00:00+03:00').toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' });
  const keyboard: any[] = [];
  slots.forEach((s, i) => {
    const time = new Date(s.slot_time).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' });
    if (i % 3 === 0) keyboard.push([]);
    keyboard[keyboard.length - 1].push({ text: time, callback_data: `cbook_time_${s.id}` });
  });
  keyboard.push([{ text: '⬅ К выбору дня', callback_data: 'cbook_days' }]);
  return { text: `📅 *${dayRu}* — выбери время:`, keyboard };
}

// ===== Клиент: Мои записи =====
async function buildClientAppointments(chatId: string) {
  // Активные записи
  const { data: apps } = await supabase.from('appointments')
    .select('id, service, price, status, slots!inner ( slot_time )')
    .eq('chat_id', chatId)
    .in('status', ['new', 'confirmed'])
    .gte('slots.slot_time', new Date().toISOString())
    .order('slots(slot_time)');

  // Завершенные записи без отзыва
  const { data: noReviewApps } = await supabase.from('appointments')
    .select('id, service, price, status, slots!inner ( slot_time )')
    .eq('chat_id', chatId)
    .eq('status', 'completed')
    .is('review_rating', null)
    .order('slots(slot_time)', { ascending: false })
    .limit(3);
  
  if ((!apps || !apps.length) && (!noReviewApps || !noReviewApps.length)) return { text: 'У тебя пока нет активных записей. Вызови /start, чтобы записаться.', keyboard: [] };
  
  let text = '📋 *Твои записи:*\n\n';
  const keyboard: any[] = [];
  let counter = 1;

  if (apps && apps.length > 0) {
     apps.forEach((a: any) => {
       const time = new Date(slotTimeValue(a.slots)).toLocaleString('ru-RU', {
         weekday: 'short', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow'
       });
       text += `*${counter}.* ${time}\nУслуга: ${a.service}\nСтатус: ${statusRu(a.status)}\n\n`;
       keyboard.push([{ text: `❌ Отменить №${counter}`, callback_data: `cbook_cancel_${a.id}` }]);
       counter++;
     });
  }

  if (noReviewApps && noReviewApps.length > 0) {
     text += `\n⭐️ *Ждут твоей оценки:*\n\n`;
     noReviewApps.forEach((a: any) => {
       const time = new Date(slotTimeValue(a.slots)).toLocaleString('ru-RU', {
         weekday: 'short', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow'
       });
       text += `*${counter}.* ${time}\nУслуга: ${a.service}\n`;
       
       // Для отзыва просто перенаправим их на флоу запроса отзыва
       keyboard.push([
          { text: `1⭐️`, callback_data: `creview_star_1_${a.id}` },
          { text: `2⭐️`, callback_data: `creview_star_2_${a.id}` },
          { text: `3⭐️`, callback_data: `creview_star_3_${a.id}` },
          { text: `4⭐️`, callback_data: `creview_star_4_${a.id}` },
          { text: `5⭐️`, callback_data: `creview_star_5_${a.id}` }
       ]);
       counter++;
     });
  }

  keyboard.push([{ text: '⬅ В главное меню', callback_data: 'cbook_menu' }]);
  return { text, keyboard };
}

async function deleteMessage(chatId: number | string, messageId: number) {
  await tg('deleteMessage', { chat_id: chatId, message_id: messageId });
}

async function answerCallbackQuery(callbackQueryId: string, text: string) {
  await tg('answerCallbackQuery', { callback_query_id: callbackQueryId, text, show_alert: true });
}

async function editMessageText(chatId: number, messageId: number, text: string, keyboard: any[] | null) {
  await tg('editMessageText', {
    chat_id: chatId,
    message_id: messageId,
    text: text,
    parse_mode: 'Markdown',
    reply_markup: keyboard ? { inline_keyboard: keyboard } : undefined,
  });
}
