#!/usr/bin/env node
// Persian check for ZENCORE: sends a few formal Persian prompts through the
// real agent and reports language, tone, word order and how long each answer
// took. The prompts only ask for text, so no file on this computer is touched.
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'zencore-fa-'));
process.env.AGENT_HOME = home;

const { runTurn, languageOf } = await import('./agent.js');
const { pickModels } = await import('./lmstudio.js');

const PERSIAN = /[\u0600-\u06FF]/;
const SLANG =
  /(?:^|[\s،؛.!؟?«»()\-])(?:خب|ببین|داداش|آره|باشه|اوکی|باحال|رفیق|چیه|دوستم|ممنون|نه بابا|خوبه)(?=$|[\s،؛.!؟?«»()\-])/;

const cases = [
  {
    name: 'formal intro',
    prompt: 'سلام. رسمی و کوتاه خودت را معرفی کن: چه کسی هستی و چه کاری می‌کنی؟',
    min: 20,
    max: 500,
  },
  {
    name: 'word order',
    prompt: 'این جمله را با ترتیب درست فارسی بازنویسی کن و فقط جمله‌ی درست را بنویس: «من دیروز رفتم به خانه.»',
    min: 8,
    max: 300,
    extra: (a) => a.includes('دیروز') && a.includes('خانه'),
  },
  {
    name: 'formal explanation',
    prompt: 'در دو جمله‌ی رسمی توضیح بده تفاوت فایل و پوشه چیست.',
    min: 20,
    max: 500,
    extra: (a) => a.includes('فایل') && a.includes('پوش'),
  },
  {
    name: 'literary sentence',
    prompt: 'یک جمله‌ی کوتاه و ادبی درباره‌ی پاییز بنویس.',
    min: 8,
    max: 200,
  },
];

function problems(answer, testCase) {
  const found = [];
  const text = String(answer || '').trim();
  if (!text) found.push('empty answer');
  if (text && !PERSIAN.test(text)) found.push('not Persian');
  if (text && languageOf(text) !== 'fa') found.push('language check says not Persian');
  if (SLANG.test(text)) found.push('casual / spoken words');
  const len = text.length;
  if (len < testCase.min) found.push(`too short (${len} chars)`);
  if (len > testCase.max) found.push(`too long (${len} chars)`);
  if (testCase.extra && text && !testCase.extra(text)) found.push('expected words missing');
  return found;
}

try {
  await pickModels();
} catch (err) {
  console.error(`\n  ■ cannot run the Persian test: ${err.message}\n`);
  fs.rmSync(home, { recursive: true, force: true });
  process.exit(1);
}

console.log(`\n  Persian test · ${cases.length} prompts · model ${process.env.AGENT_MODEL || 'auto'}\n`);

let failed = 0;
let totalMs = 0;

for (const testCase of cases) {
  const started = performance.now();
  let answer = '';
  try {
    const out = await runTurn({ input: testCase.prompt });
    answer = out.answer;
  } catch (err) {
    answer = `ERROR: ${err.message}`;
  }
  const ms = Math.round(performance.now() - started);
  totalMs += ms;

  const found = problems(answer, testCase);
  if (found.length) failed++;
  console.log(`  ${found.length ? '✗' : '✓'} ${testCase.name} · ${(ms / 1000).toFixed(1)}s`);
  if (found.length) {
    console.log(`      ${found.join(', ')}`);
    console.log(`      ${answer.replace(/\s+/g, ' ').slice(0, 300)}`);
  }
}

console.log(
  `\n  ${cases.length - failed}/${cases.length} passed · total ${(totalMs / 1000).toFixed(1)}s` +
    ` · average ${(totalMs / cases.length / 1000).toFixed(1)}s per answer\n`,
);

fs.rmSync(home, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
