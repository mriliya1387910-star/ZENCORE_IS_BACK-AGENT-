import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { embed } from './lmstudio.js';

const storePath = () => path.join(config.memoryDir, 'memory.json');
const sessionPath = () => path.join(config.memoryDir, 'session.json');

function ensureDir() {
  fs.mkdirSync(config.memoryDir, { recursive: true });
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  ensureDir();
  fs.writeFileSync(file, JSON.stringify(value, null, 2), 'utf8');
}

function cosine(a, b) {
  let dot = 0, na = 0, nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
}

// Whole-word overlap (substring matching made "کار" hit "کاربر" and wrecked the
// ranking on Persian text).
function keywordScore(query, text) {
  const words = new Set(
    query.toLowerCase().match(/[\p{L}\p{N}]+/gu)?.filter((w) => w.length > 2) ?? [],
  );
  if (!words.size) return 0;
  const tokens = new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  let hits = 0;
  for (const w of words) if (tokens.has(w)) hits++;
  return hits / words.size;
}

export function listFacts() {
  return readJson(storePath(), { facts: [] }).facts;
}

export async function remember(text) {
  const clean = String(text || '').trim();
  if (!clean) throw new Error('nothing to remember');
  const db = readJson(storePath(), { facts: [] });
  const duplicate = db.facts.find((f) => f.text.toLowerCase() === clean.toLowerCase());
  if (duplicate) return duplicate;

  let vec = null;
  try {
    const [v] = await embed([clean]);
    if (Array.isArray(v) && v.length) vec = v;
  } catch {
    // No embedding model: the fact is still stored and found by keyword.
  }
  const fact = { id: db.facts.length + 1, text: clean, at: new Date().toISOString(), vec };
  db.facts.push(fact);
  writeJson(storePath(), db);
  return fact;
}

/**
 * Add many facts at once (one embedding request per 32 lines instead of per fact).
 * Duplicates are skipped. Returns { added, skipped }.
 */
export async function rememberMany(texts) {
  const db = readJson(storePath(), { facts: [] });
  const known = new Set(db.facts.map((f) => f.text.toLowerCase()));
  const unique = [];
  for (const raw of texts) {
    const clean = String(raw ?? '').trim();
    if (!clean || known.has(clean.toLowerCase())) continue;
    known.add(clean.toLowerCase());
    unique.push(clean);
  }
  const skipped = texts.length - unique.length;
  if (!unique.length) return { added: [], skipped };

  let vectors = [];
  try {
    for (let i = 0; i < unique.length; i += 32) {
      const chunk = unique.slice(i, i + 32);
      const got = await embed(chunk);
      if (!Array.isArray(got) || got.length !== chunk.length) throw new Error('unexpected embedding count');
      vectors.push(...got);
    }
  } catch {
    vectors = []; // still store the text: keyword search finds it
  }

  const added = unique.map((text, i) => ({
    id: db.facts.length + i + 1,
    text,
    at: new Date().toISOString(),
    vec: Array.isArray(vectors[i]) && vectors[i].length ? vectors[i] : null,
  }));
  db.facts.push(...added);
  writeJson(storePath(), db);
  return { added, skipped };
}

export function forget(idOrAll) {
  const db = readJson(storePath(), { facts: [] });
  if (idOrAll === 'all') {
    const n = db.facts.length;
    writeJson(storePath(), { facts: [] });
    return n;
  }
  const id = Number(idOrAll);
  const before = db.facts.length;
  db.facts = db.facts.filter((f) => f.id !== id);
  writeJson(storePath(), db);
  return before - db.facts.length;
}

/** Semantic (+ keyword) lookup; returns an array of fact strings. */
export async function searchFacts(query, k = 5) {
  const db = readJson(storePath(), { facts: [] });
  if (!db.facts.length) return [];

  let qvec = null;
  try {
    const [v] = await embed([query]);
    if (Array.isArray(v) && v.length) qvec = v;
  } catch {
    // fall through to keyword matching
  }

  // The embedding model is much weaker in Persian than in English, so a literal
  // word match (a product name, an error code) is blended into the ranking
  // instead of being used only when there is no vector at all.
  const minCos = Number(process.env.AGENT_MEM_THRESHOLD ?? 0.58);
  const minKeyword = 0.34;

  const scored = db.facts.map((f) => {
    const kw = keywordScore(query, f.text);
    const cos = qvec && f.vec?.length ? cosine(qvec, f.vec) : 0;
    // A literal word match is a stronger signal than this model's Persian
    // similarity, so it is weighted above the cosine score.
    return { text: f.text, cos, kw, score: cos + 1.2 * kw };
  });

  return scored
    .filter((s) => s.cos >= minCos || s.kw >= minKeyword)
    .sort((a, b) => b.score - a.score)
    .slice(0, k)
    .map((s) => s.text);
}

// Turns where the model refused, or only pasted code for the user to save by
// hand, must not be replayed: a small model copies them and starts refusing
// file tasks in the next run too.
const POISONED_TURN =
  /(cannot|can't|unable to|don't have access|do not have access|no access|you can (save|copy)|copy and paste|save this (file|script)|نمی\s?توانم|دسترسی ندارم)/i;

export function loadSession() {
  const db = readJson(sessionPath(), { messages: [] });
  const raw = Array.isArray(db.messages) ? db.messages : [];
  const clean = [];
  for (const m of raw) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) continue;
    const content = String(m.content ?? '');
    if (m.role === 'assistant' && POISONED_TURN.test(content)) {
      if (clean.length && clean[clean.length - 1].role === 'user') clean.pop();
      continue;
    }
    clean.push({ role: m.role, content });
  }
  return clean;
}

export function saveSession(messages) {
  writeJson(sessionPath(), { messages: messages.slice(-40) });
}

export function clearSession() {
  writeJson(sessionPath(), { messages: [] });
}
