#!/usr/bin/env node
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { config } from './config.js';
import { pickModels } from './lmstudio.js';
import { runTurn } from './agent.js';
import * as memory from './memory.js';
import {
  c,
  boot,
  header,
  statusBar,
  createFaceLine,
  userLine,
  agentLine,
  toolLine,
  note,
  warn,
  error,
  rule,
} from './ui.js';

const faceLine = createFaceLine();

async function turn(history, text) {
  userLine(text);
  faceLine.start('thinking');
  try {
    const out = await runTurn({
      input: text,
      history,
      onTool: (call) => toolLine(call),
      log: (m) => note(m),
    });
    faceLine.stop();
    agentLine(out.answer);
    memory.saveSession(out.history);
    return out.history;
  } catch (err) {
    faceLine.stop();
    error(err.message);
    return history;
  }
}

function factsCount() {
  try {
    return memory.listFacts().length;
  } catch {
    return 0;
  }
}

function help() {
  rule('COMMANDS');
  note('/help              this list');
  note('/mem               long-term memory');
  note('/remember <text>   save a fact to long-term memory');
  note('/forget <id|all>   drop a memory');
  note('/clear             forget this conversation (keeps memory)');
  note('/status            model / folder / memory');
  note('/exit              quit');
  console.log('');
}

async function main() {
  await boot();

  faceLine.start('scanner');
  let models;
  try {
    models = await pickModels();
  } catch (err) {
    faceLine.stop();
    error(err.message);
    process.exit(1);
  }
  faceLine.stop();

  header({
    model: config.model || '(none)',
    embed: config.embedModel,
    folder: config.workspace,
    facts: factsCount(),
    shell: config.allowShell,
  });
  if (!config.embedModel) warn('no embedding model — memory falls back to keyword matching');

  const taskIndex = process.argv.indexOf('--task');
  let history = config.freshSession ? [] : memory.loadSession();
  if (config.freshSession) memory.clearSession();

  if (taskIndex !== -1) {
    const task = process.argv[taskIndex + 1];
    if (!task) {
      error('--task needs a prompt');
      process.exit(1);
    }
    await turn(history, task);
    return;
  }

  if (history.length) note(`session resumed · ${history.length} messages ( /clear to start over )`);

  const rl = readline.createInterface({ input, output });
  const promptText = () => `${c.bold(c.green('> '))}`;

  for (;;) {
    statusBar({
      model: config.model,
      facts: factsCount(),
      shell: config.allowShell,
      state: 'READY',
    });
    let line;
    try {
      line = (await rl.question(promptText())).trim();
    } catch {
      break;
    }
    if (!line) continue;

    if (line.startsWith('/')) {
      const [cmd, ...rest] = line.slice(1).split(/\s+/);
      if (cmd === 'exit' || cmd === 'quit') break;
      if (cmd === 'help') {
        help();
        continue;
      }
      if (cmd === 'mem') {
        const facts = memory.listFacts();
        rule('MEMORY');
        if (!facts.length) note('(empty)');
        for (const f of facts) note(`#${f.id}  ${f.text}`);
        console.log('');
        continue;
      }
      if (cmd === 'remember') {
        const text = rest.join(' ').trim();
        if (!text) {
          warn('usage: /remember <text>');
          continue;
        }
        try {
          const fact = await memory.remember(text);
          note(`remembered #${fact.id}`);
        } catch (err) {
          error(err.message);
        }
        continue;
      }
      if (cmd === 'forget') {
        const n = memory.forget(rest[0] || 'all');
        note(`removed ${n} fact(s)`);
        continue;
      }
      if (cmd === 'clear') {
        history = [];
        memory.clearSession();
        note('context cleared');
        continue;
      }
      if (cmd === 'status') {
        rule('STATUS');
        note(`model  : ${config.model}`);
        note(`embed  : ${config.embedModel || '(none)'}`);
        note(`folder : ${config.workspace}`);
        note(`memory : ${config.memoryDir} (${factsCount()} facts)`);
        note(`shell  : ${config.allowShell ? 'on' : 'off'}`);
        console.log('');
        continue;
      }
      warn(`unknown command: /${cmd}`);
      continue;
    }

    history = await turn(history, line);
  }

  rl.close();
  console.log(c.dim('\n  bye. ( ◉_◉ )\n'));
}

main();
