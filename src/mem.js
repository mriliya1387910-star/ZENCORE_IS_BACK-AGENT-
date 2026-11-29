#!/usr/bin/env node
// Manage ZENCORE's long-term memory without talking to the model.
//   node src/mem.js add "the user prefers tabs"
//   node src/mem.js import facts.txt      (one fact per line, # = comment)
//   node src/mem.js list
//   node src/mem.js forget 3 | all
//   node src/mem.js <free text>           (same as: add)
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { pickModels } from './lmstudio.js';
import * as memory from './memory.js';

const [, , cmd = '', ...rest] = process.argv;

function report({ added, skipped }) {
  console.log(`added ${added.length} fact(s)${skipped ? `, skipped ${skipped} (empty or duplicate)` : ''}`);
  for (const f of added) console.log(`  #${f.id}  ${f.text.slice(0, 100)}`);
}

// The embedding model id is normally resolved at startup; without this the
// facts would be stored without vectors and only keyword search would work.
async function ensureEmbedModel() {
  try {
    await pickModels();
  } catch {
    // LM Studio off: store the text anyway, it is still found by keywords
  }
}

async function addText(text) {
  if (!text.trim()) {
    console.error('nothing to add');
    process.exit(1);
  }
  await ensureEmbedModel();
  report(await memory.rememberMany([text]));
}

async function importFile(file) {
  const abs = path.resolve(config.workspace, file);
  if (!fs.existsSync(abs)) {
    console.error(`no such file: ${abs}`);
    process.exit(1);
  }
  const lines = fs
    .readFileSync(abs, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
  if (!lines.length) {
    console.log('the file has no facts (one per line, # for comments)');
    return;
  }
  console.log(`importing ${lines.length} line(s) from ${file}`);
  await ensureEmbedModel();
  report(await memory.rememberMany(lines));
}

function listFacts() {
  const facts = memory.listFacts();
  if (!facts.length) {
    console.log(`memory is empty (${config.memoryDir})`);
    return;
  }
  for (const f of facts) console.log(`#${f.id}\t${f.text}`);
  console.log(`\n${facts.length} fact(s) in ${config.memoryDir}`);
}

async function main() {
  if (cmd === '' || cmd === 'list' || cmd === 'ls') return listFacts();
  if (cmd === 'add' || cmd === 'remember') return addText(rest.join(' '));
  if (cmd === 'import' || cmd === 'file') {
    if (!rest[0]) {
      console.error('usage: node src/mem.js import facts.txt');
      process.exit(1);
    }
    return importFile(rest[0]);
  }
  if (cmd === 'forget' || cmd === 'drop') {
    if (!rest[0]) {
      console.error('usage: node src/mem.js forget <id|all>');
      process.exit(1);
    }
    console.log(`removed ${memory.forget(rest[0])} fact(s)`);
    return;
  }
  // Anything else is a fact to add: node src/mem.js the user likes dark mode
  return addText([cmd, ...rest].join(' '));
}

main().catch((err) => {
  console.error(`error: ${err.message}`);
  process.exit(1);
});
