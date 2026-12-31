import { standardEmoji } from './emoji.ts';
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

async function removeBlocked(chat: string) {
  const { error } = await supabase.rpc('ns_block_contact', { p_chat: chat, p_master: MASTER_CHAT_ID });
  if (error) throw new Error('Failed to exclude blocked contact');
}

async function contactEvent(id: string, event: 'block' | 'start', date: number, updateId: number, name = '') {
  if (!Number.isSafeInteger(date) || date <= 0 || !Number.isSafeInteger(updateId) || updateId < 0) return false;
  const { data, error } = await supabase.rpc('ns_contact_event', {
    p_chat: id, p_master: MASTER_CHAT_ID, p_event: event, p_time: date, p_update: updateId, p_name: name,
  });
  if (error) throw new Error('Failed to process client status');
  return data === true;
}

// Only called for authenticated Telegram updates. Unblocking alone does not opt a client back in.
export async function handleMembership(event: any, updateId: number) {
  const member = event?.new_chat_member;
  if (event?.chat?.type !== 'private' || member?.status !== 'kicked' ||
      member.user?.is_bot !== true || String(member.user.id) !== BOT_TOKEN.split(':')[0]) return;
  const id = clientChat(event.chat.id);
  if (id) await contactEvent(id, 'block', event.date, updateId);
}

export async function handleClientStart(message: any, updateId: number) {
  const id = clientChat(message?.chat?.id);
  const sender = message?.from;
  if (!id || message.chat.type !== 'private' || sender?.is_bot !== false || String(sender.id) !== id ||
      message.forward_origin || message.via_bot) return false;
  const name = [sender.first_name, sender.last_name].filter(Boolean).join(' ').trim();
  return await contactEvent(id, 'start', message.date, updateId, name);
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
    if (id) await removeBlocked(id).catch(() => console.error('Failed to exclude blocked contact'));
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
