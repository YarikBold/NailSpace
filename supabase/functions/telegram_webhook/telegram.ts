import { emoji, standardEmoji } from './emoji.ts';
import { createClient } from 'npm:@supabase/supabase-js@2.119.2';

// Все значения — из секретов (supabase secrets set ...)
const BOT_TOKEN = Deno.env.get('TELEGRAM_BOT_TOKEN')!;
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!; // внедряется автоматически
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!; // внедряется автоматически
const MASTER_CHAT_ID = Deno.env.get('TELEGRAM_CHAT_ID')!;

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
const TG = `https://api.telegram.org/bot${BOT_TOKEN}`;

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function json(obj: unknown, status = 200) {
  return new Response(JSON.stringify(obj), {
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    status,
  });
}

function clientChat(id: unknown): string | null {
  if (typeof id !== 'string' && !Number.isSafeInteger(id)) return null;
  const chat = String(id);
  return /^[1-9]\d{0,18}$/.test(chat) && /^[1-9]\d+$/.test(MASTER_CHAT_ID) && chat !== MASTER_CHAT_ID
    ? chat : null;
}

type ContactAlert = {
  id: number;
  chat_id: string;
  blocked: boolean;
  display_name: string | null;
  username: string | null;
  happened_at: string;
  attempts: number;
};

function alertMessage(alert: ContactAlert) {
  const name = (alert.display_name || 'Имя не указано').replace(/[\r\n\t]+/g, ' ')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const nick = /^@[a-zA-Z0-9_]{1,32}$/.test(alert.username || '') ? alert.username : 'Ник не указан';
  const stamp = new Date(Date.parse(alert.happened_at) + 10800000).toISOString();
  const when = stamp.slice(8,10) + '.' + stamp.slice(5,7) + ' · ' + stamp.slice(11,16) + ' МСК';
  const heading = alert.blocked
    ? emoji('warning') + ' <b>Клиент заблокировал бота</b>'
    : emoji('heart') + ' <b>Клиент вернулся</b>';
  return {
    chat_id: MASTER_CHAT_ID,
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
    text: heading + '\n\n<blockquote><b>' + name + '</b>\n' + nick +
      (nick === 'Ник не указан' ? ' · ID ' + alert.chat_id : '') +
      '</blockquote>\n\n<i>' + when + '</i>',
  };
}

export async function deliverContactAlerts() {
  if (!/^[1-9]\d+$/.test(MASTER_CHAT_ID)) return;
  for (let i = 0; i < 10; i++) {
    const { data, error } = await supabase.rpc('ns_claim_contact_alert');
    if (error) throw new Error('Cannot claim contact alert');
    const alert: ContactAlert | undefined = data?.[0];
    if (!alert) return;
    const reply = await tg('sendMessage', alertMessage(alert));
    const table = supabase.from('ns_contact_alerts');
    const retry = reply?.ok === false && reply.error_code === 429 && alert.attempts < 4;
    const change = retry ? table.update({
      ready_at: new Date(Date.now() + Math.max(5, Number(reply.parameters?.retry_after) || 60) * 1000).toISOString(),
      claimed_at: null,
    }) : table.delete();
    const out = await change.eq('id', alert.id).eq('attempts', alert.attempts);
    if (out.error) throw new Error('Cannot finish contact alert');
    if (!reply?.ok) return; // Never replay an ambiguous delivery.
  }
}

async function contactEvent(id: string, event: 'block' | 'start' | 'blocked_send',
  date: number | null, updateId: number | null, user?: {first_name?: string; last_name?: string; username?: string}) {
  if (event !== 'blocked_send' && (!Number.isSafeInteger(date) || Number(date) <= 0 ||
      !Number.isSafeInteger(updateId) || Number(updateId) < 0)) return false;
  const name = [user?.first_name, user?.last_name].filter(Boolean).join(' ').trim();
  const { data, error } = await supabase.rpc('ns_contact_change', {
    p_chat: id, p_master: MASTER_CHAT_ID, p_event: event, p_time: date, p_update: updateId,
    p_name: name, p_username: user?.username || null,
  });
  if (error) throw new Error('Failed to process client status');
  if (data?.notify) {
    const delivery = deliverContactAlerts().catch(() => console.error('Master contact alert failed'));
    const runtime = (globalThis as any).EdgeRuntime;
    if (runtime?.waitUntil) runtime.waitUntil(delivery);
    else await delivery;
  }
  return data?.accepted === true;
}

// Only called for authenticated Telegram updates. Unblocking alone does not opt a client back in.
export async function handleMembership(event: any, updateId: number) {
  const member = event?.new_chat_member;
  if (event?.chat?.type !== 'private' || member?.status !== 'kicked' ||
      member.user?.is_bot !== true || String(member.user.id) !== BOT_TOKEN.split(':')[0]) return;
  const id = clientChat(event.chat.id);
  if (id) {
    const sender = String(event.from?.id) === id ? event.from : {};
    await contactEvent(id, 'block', event.date, updateId, { ...sender, ...event.chat });
  }
}

export async function handleClientStart(message: any, updateId: number) {
  const id = clientChat(message?.chat?.id);
  const sender = message?.from;
  if (!id || message.chat.type !== 'private' || sender?.is_bot !== false || String(sender.id) !== id ||
      message.forward_origin || message.via_bot) return false;
  return await contactEvent(id, 'start', message.date, updateId, sender);
}

async function tg(method: string, payload: unknown) {
  let response = await request(method, JSON.stringify(payload));
  // Retry only an explicit format rejection, never a timeout, flood limit or uncertain delivery.
  if (response?.ok === false && response.error_code === 400 &&
    /emoji|entit(?:y|ies)|button|premium|document_invalid/i.test(response.description || '')) {
    const fallback = standardEmoji(payload);
    if (fallback) response = await request(method, fallback);
  }
  if (method.startsWith('send') && response?.ok === false && response.error_code === 403 &&
      /^(?:Forbidden:\s*)?bot was blocked by the user$/i.test(String(response.description).trim())) {
    const id = clientChat((payload as {chat_id?: unknown})?.chat_id);
    // Keep the original Telegram outcome even if contact persistence fails.
    if (id) await contactEvent(id, 'blocked_send', null, null).catch(() => console.error('Failed to exclude blocked contact'));
  }
  return response;
}
async function request(method:string, bodyJson:string) {
  const res = await fetch(`${TG}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: bodyJson,
  }).catch(() => null);
  if (!res) {
    console.error(`Telegram API unavailable [${method}]`);
    return null;
  }
  const body = await res.json().catch(() => null);
  if (!res.ok || body?.ok === false) {
    const err = body?.description || 'unknown error';
    console.error(`Telegram API error [${method}]:`, res.status, err);
  }
  return body;
}

async function validateInitData(initData: unknown) {
  if (typeof initData !== 'string' || !initData) return null;
  const params = new URLSearchParams(initData);
  const receivedHash = params.get('hash');
  const authDate = Number(params.get('auth_date') || 0);
  const userJson = params.get('user');
  if (!receivedHash || !userJson || !authDate || !Number.isFinite(authDate) || Date.now() / 1000 - authDate > 86400 || authDate > Date.now() / 1000 + 60) return null;
  const dataCheckString = [...params.entries()]
    .filter(([key]) => key !== 'hash')
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
  const encoder = new TextEncoder();
  const secretKey = await crypto.subtle.importKey('raw', encoder.encode('WebAppData'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const secret = await crypto.subtle.sign('HMAC', secretKey, encoder.encode(BOT_TOKEN));
  const checkKey = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', checkKey, encoder.encode(dataCheckString)));
  const expectedHash = [...signature].map(b => b.toString(16).padStart(2, '0')).join('');
  if (!sameSecret(expectedHash, receivedHash)) return null;
  const user = JSON.parse(userJson);
  return Number.isSafeInteger(user.id) && user.id > 0 ? user : null;
}

async function validateMasterInitData(initData: unknown) {
  const user = await validateInitData(initData);
  return user && String(user.id) === MASTER_CHAT_ID ? MASTER_CHAT_ID : null;
}

function sameSecret(expected: string | undefined, actual: string | null) {
  if (!expected || !actual || actual.length !== expected.length) return false;
  let difference = 0;
  for (let i = 0; i < expected.length; i++) difference |= expected.charCodeAt(i) ^ actual.charCodeAt(i);
  return difference === 0;
}

export { BOT_TOKEN, MASTER_CHAT_ID, SUPABASE_URL, TG, corsHeaders, json, sameSecret, supabase, tg, validateInitData, validateMasterInitData };
