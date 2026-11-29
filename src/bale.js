#!/usr/bin/env node
// Bale (ble.ir) bridge: chat with the same agent from a phone.
// Bale's Bot API is Telegram-compatible: https://tapi.bale.ai/bot<token>/<method>
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { pickModels } from './lmstudio.js';
import { runTurn } from './agent.js';
import * as memory from './memory.js';
import { setPermissionAsker } from './permission.js';

const API = (process.env.BALE_API || 'https://tapi.bale.ai').replace(/\/+$/, '');
const TOKEN = (process.env.BALE_TOKEN || '').trim();
const ALLOWED = (process.env.BALE_ALLOWED_CHATS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const STORE = path.join(config.memoryDir, 'bale');
const MAX_TEXT = 3900; // Bale splits long messages; keep some headroom

if (!TOKEN) {
  console.error('BALE_TOKEN is missing. Put it in .env (BALE_TOKEN=123:abc) and run again.');
  process.exit(1);
}
if (!ALLOWED.length) {
  console.warn('! No BALE_ALLOWED_CHATS set: every user who finds the bot can run tools on this computer.');
}

function log(...parts) {
  console.log(new Date().toISOString().slice(11, 19), ...parts);
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2), 'utf8');
}

async function api(method, payload = {}, timeoutMs = 60_000) {
  let res;
  // Mobile connections drop for a second or two: retry before giving up.
  for (let attempt = 1; ; attempt++) {
    try {
      res = await fetch(`${API}/bot${TOKEN}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
      break;
    } catch (err) {
      if (attempt >= 3) throw new Error(`${method}: cannot reach Bale (${err.message})`);
      log(`${method}: network hiccup, retry ${attempt}/2`);
      await new Promise((r) => setTimeout(r, attempt * 1000));
    }
  }
  const json = await res.json().catch(() => null);
  if (!res.ok || !json || json.ok === false) {
    throw new Error(`${method} failed: ${json?.description || `HTTP ${res.status}`}`);
  }
  return json.result;
}

async function send(chatId, text) {
  const body = String(text ?? '').trim() || '(empty answer)';
  const limit = Math.min(body.length, 12_000);
  for (let i = 0; i < limit; i += MAX_TEXT) {
    await api('sendMessage', { chat_id: chatId, text: body.slice(i, i + MAX_TEXT) });
  }
}

// ------------------------------------------------------ permission answers

// A pending "may I touch this path outside the project?" question per chat.
const pendingAsks = new Map();

function waitForYesNo(chatId, timeoutMs) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingAsks.delete(chatId);
      resolve(false);
    }, timeoutMs);
    pendingAsks.set(chatId, (text) => {
      clearTimeout(timer);
      pendingAsks.delete(chatId);
      resolve(/^(y|yes|yep|ok|okay|sure|بله|بلی|آره|اره|آری|باشه|اجازه)$/i.test(text.trim()));
    });
  });
}

// ---------------------------------------------------------------- history

const historyCache = new Map();

function historyPath(chatId) {
  return path.join(STORE, `${chatId}.json`);
}

function loadHistory(chatId) {
  if (historyCache.has(chatId)) return historyCache.get(chatId);
  const messages = readJson(historyPath(chatId), { messages: [] }).messages;
  const history = Array.isArray(messages)
    ? messages.filter((m) => m && (m.role === 'user' || m.role === 'assistant')).slice(-20)
    : [];
  historyCache.set(chatId, history);
  return history;
}

function saveHistory(chatId, history) {
  const trimmed = history.slice(-20);
  historyCache.set(chatId, trimmed);
  writeJson(historyPath(chatId), { messages: trimmed });
}

// ---------------------------------------------------------------- replies

function helpText() {
  return [
    'ZENCORE — ایجنت کدنویسی لوکال',
    '',
    'هر پیامی بفرستی به مدل تحویل داده می‌شه و می‌تونه فایل بسازه، بخونه و ویرایش کنه.',
    '',
    '/help    همین راهنما',
    '/status  مدل، پوشه، حافظه',
    '/clear   پاک کردن گفت‌وگوی این چت',
    '/mem     حافظه‌ی بلندمدت',
    '',
    'نکته: ابزارها روی کامپیوتر خودت اجرا می‌شن، نه روی سرور.',
  ].join('\n');
}

function statusText() {
  let facts = 0;
  try {
    facts = memory.listFacts().length;
  } catch {
    facts = 0;
  }
  return [
    `model: ${config.model || '?'}`,
    `folder: ${config.workspace}`,
    `memory: ${facts} facts`,
    `shell: ${config.allowShell ? 'on' : 'off'}`,
    `steps: up to ${config.maxSteps}`,
  ].join('\n');
}

// ---------------------------------------------------------------- one turn

async function handleMessage(chatId, text) {
  const history = loadHistory(chatId);
  const command = text.trim().toLowerCase();

  if (command === '/start') return send(chatId, helpText());
  if (command === '/help') return send(chatId, helpText());
  if (command === '/status') return send(chatId, statusText());
  if (command === '/clear') {
    saveHistory(chatId, []);
    return send(chatId, 'گفت‌وگو پاک شد. حافظه‌ی بلندمدت دست‌نخورده ماند.');
  }
  if (command === '/mem') {
    const facts = memory.listFacts();
    return send(
      chatId,
      facts.length ? facts.map((f) => `#${f.id} ${f.text}`).join('\n') : 'حافظه خالیه.',
    );
  }

  // Outside the project folder the user has to say yes from the chat itself.
  setPermissionAsker(async ({ action, target }) => {
    // Deleting outside the project is asked every single time and never becomes
    // a folder-wide "always": one yes on the Desktop once wiped nine paths.
    const isDelete = action === 'delete';
    await send(
      chatId,
      isDelete
        ? `🗑️ اجازه‌ی حذف واقعی (برگشت‌ناپذیر):\n${target}\n\n«بله» = همین یکی رو حذف کن · «نه» = لغو (۳ دقیقه صبر می‌کنم)`
        : `⚠️ اجازه می‌دی ZENCORE بیرون از پوشه‌ی پروژه ${action === 'write' ? 'بنویسه' : 'بخونه'}؟\n${target}\n\n«بله» = اجازه بده (این پوشه تا پایان اجرا آزاد می‌شه) · «نه» = لغو (۳ دقیقه صبر می‌کنم)`,
    );
    const ok = await waitForYesNo(chatId, 180_000);
    if (!ok) return false;
    return isDelete ? 'once' : 'always';
  });

  await send(chatId, '⏳ در حال کار…');
  const started = Date.now();
  try {
    const out = await runTurn({
      input: text,
      history,
      onTool: (call) => log(`  tool ${call.tool}${call.error ? ` (error: ${call.error})` : ''}`),
      log: (m) => log(`  ${m}`),
    });
    saveHistory(chatId, out.history);
    log(`answered in ${Math.round((Date.now() - started) / 1000)}s`);
    await send(chatId, out.answer);
  } catch (err) {
    log(`turn failed: ${err.message}`);
    await send(chatId, `⚠️ ${err.message}`);
  }
}

// ---------------------------------------------------------------- polling

let offset = readJson(path.join(STORE, 'offset.json'), { offset: 0 }).offset || 0;
let queue = Promise.resolve();
// Polling no longer waits for the acknowledgement, so the same update can be
// fetched twice; handle each update id once.
const seen = new Set();

function enqueue(update) {
  // Answer a pending permission question immediately: it must not wait behind
  // the turn that asked it.
  const early = update.message || update.edited_message;
  const earlyChat = early?.chat?.id;
  const earlyText = typeof early?.text === 'string' ? early.text.trim() : '';
  const waiter = earlyChat != null ? pendingAsks.get(earlyChat) : null;
  if (waiter && earlyText) {
    log(`permission reply ${earlyChat}: ${earlyText.slice(0, 30)}`);
    waiter(earlyText);
    return queue;
  }

  queue = queue.then(async () => {
    const message = update.message || update.edited_message;
    if (!message) return; // stickers, joins, callback queries: not handled yet
    const chatId = message.chat?.id;
    const text = typeof message.text === 'string' ? message.text.trim() : '';
    if (!chatId || !text) return;
    if (ALLOWED.length && !ALLOWED.includes(String(chatId))) {
      log(`blocked chat ${chatId}`);
      await send(chatId, '⛔ این بات برای تو باز نیست. شناسه‌ی چت: ' + chatId);
      return;
    }
    log(`in ${chatId}: ${text.slice(0, 80)}`);
    await handleMessage(chatId, text);
  });
  queue = queue.catch((err) => log(`queue error: ${err.message}`));
  return queue;
}

async function main() {
  let me;
  try {
    me = await api('getMe', {}, 20_000);
  } catch (err) {
    console.error(`✖ ${err.message}`);
    console.error('Token یا اینترنت را چک کن (Bale از داخل ایران در دسترس است).');
    process.exit(1);
  }

  let models = { model: '', embedModel: '' };
  try {
    models = await pickModels();
  } catch (err) {
    console.error(`✖ LM Studio: ${err.message}`);
    console.error('اول LM Studio را باز کن و سرور لوکال را با مدل Qwen روشن کن.');
    process.exit(1);
  }

  console.log(`ZENCORE bot @${me?.username || '?'} is listening`);
  console.log(`  model : ${models.model || '?'}`);
  console.log(`  folder: ${config.workspace}`);
  console.log(`  allow : ${ALLOWED.length ? ALLOWED.join(', ') : 'everyone (set BALE_ALLOWED_CHATS to restrict)'}`);
  console.log('  stop  : Ctrl+C');

  process.on('SIGINT', () => {
    console.log('\nbye.');
    process.exit(0);
  });

  for (;;) {
    let updates = [];
    try {
      updates = (await api('getUpdates', { offset, timeout: 25, limit: 10 }, 60_000)) || [];
    } catch (err) {
      log(`poll: ${err.message}`);
      await new Promise((r) => setTimeout(r, 5000));
      continue;
    }
    for (const update of updates) {
      if (typeof update.update_id === 'number') {
        if (seen.has(update.update_id)) continue;
        seen.add(update.update_id);
        if (seen.size > 500) seen.delete(seen.values().next().value);
      }
      const handled = enqueue(update);
      // Acknowledge only once the update is handled (saving the offset first
      // loses the message for good if a turn dies), but never block polling:
      // a turn can wait minutes for a "yes" sent from the chat, and that
      // answer itself arrives as a new update.
      if (typeof update.update_id === 'number') {
        const id = update.update_id;
        handled.then(() => {
          if (id + 1 <= offset) return;
          offset = id + 1;
          writeJson(path.join(STORE, 'offset.json'), { offset });
        });
      }
    }
  }
}

main();
