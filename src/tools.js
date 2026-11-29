import fs from 'node:fs/promises';
import path from 'node:path';
import { exec, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { config, locations } from './config.js';
import * as memory from './memory.js';
import { askAccess, isGranted, grantDir } from './permission.js';

const execAsync = promisify(exec);

const IGNORE_DIRS = new Set([
  'node_modules', '.git', '.zencore', 'dist', 'build', '.next', '.nuxt',
  '__pycache__', '.venv', 'venv', '.idea', '.vscode',
]);

export const TOOL_NAMES = [
  'list_dir',
  'read_file',
  'write_file',
  'delete_file',
  'edit_file',
  'search_text',
  'remember',
  'recall',
  'run_command',
];

export const TOOLS_DOC = `1. list_dir     {"path": ".", "depth": 1}                      list a folder (depth 1-6, default 3)
2. read_file    {"path": "src/app.js", "offset": 1, "limit": 200}  read a file with line numbers
3. write_file   {"path": "notes.txt", "content": "..."}            create or overwrite a file
4. delete_file  {"path": "notes.txt", "recursive": true}           DELETE a file or a whole folder
5. edit_file    {"path": "a.js", "old_string": "...", "new_string": "..."}  replace an exact, unique snippet
6. search_text  {"pattern": "function main", "path": "."}          regex search through files
7. remember     {"text": "..."}                                    store a durable fact in long-term memory
8. recall       {"query": "..."}                                   search long-term memory
9. run_command  {"command": "npm test"}                            run a shell command (needs --shell)
Absolute paths (e.g. C:\\Users\\me\\Desktop\\x.txt) are allowed too, but anything
outside the workspace needs full disk access and the user's permission first.`;

function insideWorkspace(abs) {
  const rel = path.relative(config.workspace, abs);
  return !(rel.startsWith('..') || path.isAbsolute(rel));
}

/** Shown to the human before touching anything outside the project folder. */
function displayPath(abs) {
  return insideWorkspace(abs) ? path.relative(config.workspace, abs).split(path.sep).join('/') : abs;
}

/**
 * Resolve a tool path. Inside the workspace it is free. Outside it, full-disk
 * access must be on (`--full-access` / `/fullaccess`) AND the human must allow
 * this path (or its folder for the rest of the run).
 */
// "desktop/x.html", "~/x.html" and "%USERPROFILE%\x.html" are what people type;
// expand them to the real folders instead of creating a "Desktop" folder here.
function expandAlias(raw) {
  let out = raw
    .replace(/^~(?=$|[\\/])/, locations.home)
    .replace(/^%USERPROFILE%(?=$|[\\/])/i, locations.home);
  const desktop = out.match(/^(?:desktop|دسکتاپ)(?=$|[\\/])/i);
  if (desktop) {
    const rest = out.slice(desktop[0].length).replace(/^[\\/]+/, '');
    out = rest ? path.join(locations.desktop, rest) : locations.desktop;
  }
  return out;
}

// A small model often turns "the iamsrry folder" into C:\Users\<me>\iamsrry
// instead of the Desktop. When that guessed path does not exist but the same
// name does sit on the Desktop, use the real one (the user still approves it).
async function onDesktop(abs) {
  const name = path.basename(abs);
  if (!name) return null;
  const candidate = path.join(locations.desktop, name);
  const st = await fs.stat(candidate).catch(() => null);
  return st ? candidate : null;
}

const LOOKUP_TOOLS = new Set(['list_dir', 'read_file', 'edit_file', 'delete_file']);

/**
 * Paths whose deletion is never a request detail — it is the whole machine.
 * C:\Users\me, the Desktop itself, Documents, Downloads, a drive root.
 */
function broadTarget(abs) {
  const norm = String(abs).toLowerCase().replace(/[\\/]+$/, '');
  if (/^[a-z]:$/.test(norm)) return 'a whole drive';
  const guarded = [
    [config.workspace, 'the agent project folder'],
    [locations.home, 'your home folder'],
    [locations.desktop, 'your whole Desktop'],
    [locations.documents, 'your Documents folder'],
    [locations.downloads, 'your Downloads folder'],
  ];
  for (const [dir, what] of guarded) {
    if (!dir) continue;
    if (norm === path.resolve(dir).toLowerCase().replace(/[\\/]+$/, '')) return what;
  }
  return null;
}

// Deletes outside the project are capped per minute so one bad instruction
// cannot clear a desktop before anyone notices.
let lastDelete = { n: 0, at: 0 };

async function resolvePath(p, { write = false, tool = '', forceAsk = false } = {}) {
  const raw = expandAlias(String(p ?? '.').trim() || '.');
  let abs = path.resolve(config.workspace, raw);
  if (insideWorkspace(abs)) return abs;

  if (LOOKUP_TOOLS.has(tool)) {
    const exists = await fs.stat(abs).catch(() => null);
    if (!exists) {
      const real = await onDesktop(abs);
      if (real) abs = real;
    }
  }

  if (!config.allowFullAccess) {
    throw new Error(
      `path is outside the workspace: ${abs}. Full disk access is off — restart with --full-access ` +
        '(or type /fullaccess) and the user will be asked for permission. Meanwhile write inside ' +
        `${config.workspace} and tell the user the full path.`,
    );
  }
  // Deletes are never covered by an earlier "always this folder": that is how a
  // granted Desktop turned into deleting everything on it without a question.
  if (!forceAsk && isGranted(abs)) return abs;

  const answer = await askAccess({
    action: forceAsk ? 'delete' : write ? 'write' : 'read',
    target: abs,
    tool,
  });
  if (answer === 'always' && !forceAsk) {
    // "Yes, always" frees the folder that was asked about — but when the
    // target *is* a folder (e.g. the Desktop itself), grant that folder, not
    // its parent (C:\\Users\\me).
    const st = await fs.stat(abs).catch(() => null);
    grantDir(st && st.isDirectory() ? abs : path.dirname(abs));
    return abs;
  }
  if (answer === 'once' || answer === 'always') return abs;
  throw new Error(
    `the user denied access to ${abs}. Do not retry this path; ask them where they want to work instead.`,
  );
}

async function listDir({ path: p = '.', depth = 3 } = {}) {
  const root = await resolvePath(p, { tool: 'list_dir' });
  const maxDepth = Math.max(1, Math.min(6, Number(depth) || 3));
  const out = [];
  async function walk(dir, depth) {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name.startsWith('.') && entry.name !== '.env.example') continue;
      if (IGNORE_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      const rel = displayPath(full);
      if (entry.isDirectory()) {
        out.push(`${rel}/`);
        if (depth > 1) await walk(full, depth - 1);
      } else {
        const st = await fs.stat(full).catch(() => null);
        out.push(`${rel}${st ? `  (${st.size} B)` : ''}`);
      }
      if (out.length >= 400) return;
    }
  }
  await walk(root, maxDepth);
  if (out.length) return out.join('\n');
  // Nothing visible is not the same as nothing there: .git and friends are
  // hidden from the tree but still block removing the folder.
  const hidden = (await fs.readdir(root).catch(() => [])).filter(
    (n) => n.startsWith('.') || IGNORE_DIRS.has(n),
  );
  return hidden.length
    ? `(no visible entries, but these hidden/ignored ones exist: ${hidden.join(', ')})`
    : '(empty folder)';
}

async function deleteFile({ path: p, recursive = false } = {}) {
  if (!p) {
    throw new Error(
      'delete_file needs "path". Example: {"tool": "delete_file", "args": {"path": "desktop\\test.html"}}',
    );
  }
  // Refuse before asking: a broad path must never even reach the human as a
  // yes/no question, because "yes" there means losing a folder of projects.
  const tooBroad = broadTarget(path.resolve(config.workspace, expandAlias(String(p).trim() || '.')));
  if (tooBroad) throw new Error(`refusing to delete ${p}: it is ${tooBroad}. Delete one named file or folder inside it instead.`);

  const abs = await resolvePath(p, { write: true, tool: 'delete_file', forceAsk: true });
  const broad = broadTarget(abs);
  if (broad) throw new Error(`refusing to delete ${p}: it is ${broad}. Delete one named file or folder inside it instead.`);
  // A model handed "delete all folders" once deleted nine paths in a row, kept
  // going past the point where the user saw anything was wrong.
  if (!insideWorkspace(abs)) {
    const now = Date.now();
    const burst = now - lastDelete.at < 60_000 ? lastDelete.n + 1 : 1;
    lastDelete = { n: burst, at: now };
    if (burst > 3) {
      throw new Error(
        'stopped: 3 paths outside the project were already deleted in the last minute. ' +
          'Delete one named path, tell the user what was removed, and wait for them before continuing.',
      );
    }
  }

  const st = await fs.lstat(abs).catch(() => null);
  if (!st) {
    return `${p} does not exist at ${abs} — nothing to delete (it may already be gone)`;
  }
  if (st.isDirectory()) {
    // Hidden entries (.git, .env) count too: list_dir does not show them, but
    // Windows refuses to remove a folder that still contains them.
    const left = await fs.readdir(abs).catch(() => ['?']);
    if (left.length && !recursive) {
      throw new Error(
        `${p} is a folder at ${abs} and still contains ${left.length} item(s), including hidden ones ` +
        `(${left.slice(0, 5).join(', ')}). To delete the folder with everything inside it, call ` +
        `delete_file again with {"path": "${p}", "recursive": true}.`,
      );
    }
    await fs.rm(abs, { recursive: Boolean(recursive), force: false, maxRetries: 3 });
  } else {
    await fs.unlink(abs);
  }
  const still = await fs.lstat(abs).catch(() => null);
  if (still) throw new Error(`failed to delete ${p} at ${abs}: it still exists`);
  return `deleted ${p} at ${abs}\nVerified: the path no longer exists on disk.`;
}

async function readFile({ path: p, offset = 1, limit = 200 } = {}) {
  if (!p) throw new Error('path is required');
  const abs = await resolvePath(p, { tool: 'read_file' });
  const st = await fs.stat(abs);
  if (st.isDirectory()) throw new Error(`${p} is a directory, use list_dir`);
  if (st.size > 2_000_000) throw new Error(`${p} is too large (${st.size} bytes); use search_text instead`);
  const text = await fs.readFile(abs, 'utf8');
  const lines = text.split(/\r?\n/);
  const start = Math.max(1, Number(offset) || 1);
  const lim = Math.min(2000, Math.max(1, Number(limit) || 200));
  const slice = lines.slice(start - 1, start - 1 + lim);
  const header = `${p} (lines ${start}-${start + Math.max(0, slice.length - 1)} of ${lines.length})`;
  return `${header}\n${slice.map((l, i) => `${start + i}: ${l}`).join('\n')}`;
}

/** Numbered preview of a slice of text, so the model sees what is really on disk. */
function numbered(text, from = 1, to = 14) {
  const lines = text.split(/\r?\n/);
  const start = Math.max(1, from);
  const end = Math.min(lines.length, to);
  const body = lines
    .slice(start - 1, end)
    .map((l, i) => `${start + i}: ${l.length > 160 ? `${l.slice(0, 160)}…` : l}`)
    .join('\n');
  return `${body}${lines.length > end ? `\n... (${lines.length} lines total)` : ''}`;
}

/** Catch a broken file right away instead of letting the user run it. */
function syntaxProblem(abs, ext, text) {
  if (ext === '.json') {
    try {
      JSON.parse(text);
      return null;
    } catch (err) {
      return `SYNTAX ERROR in the file you just wrote: ${err.message}`;
    }
  }
  if (ext !== '.py') return null;
  const code = 'import sys\ncompile(open(sys.argv[1], encoding="utf-8").read(), sys.argv[1], "exec")\n';
  for (const py of ['python', 'python3', 'py']) {
    const res = spawnSync(py, ['-c', code, abs], {
      encoding: 'utf8',
      timeout: 20_000,
      windowsHide: true,
    });
    if (res.error && res.error.code === 'ENOENT') continue; // no python here, skip the check
    if (res.status === 0) return null;
    const detail = `${res.stderr || res.stdout || ''}`.trim().split(/\r?\n/).slice(-3).join('\n');
    return `SYNTAX ERROR in the file you just wrote:\n${detail || 'python rejected the file'}`;
  }
  return null;
}

/**
 * Small models sometimes double-escape their JSON, so a five-line script
 * arrives as one line with literal \n and indentation. Real code never looks
 * like that, so flatten that case back into real line breaks.
 */
function unflattenEscapes(text) {
  if (/\n/.test(text)) return text;
  if (!/\\n[ \t]{2,}/.test(text) && !/\\n/.test(text.replace(/\\\\n/g, ''))) return text;
  return text.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n').replace(/\\t/g, '\t');
}

async function writeFile({ path: p, content = '' } = {}) {
  if (!p) {
    throw new Error(
      'write_file needs "path" and "content". Example: {"tool": "write_file", "args": {"path": "snake.py", "content": "import turtle"}}',
    );
  }
  const abs = await resolvePath(p, { write: true, tool: 'write_file' });
  const rawText = String(content);
  const existing = await fs.stat(abs).catch(() => null);
  // Emptying a file is not deleting it: that mistake made the agent report a
  // removal while the file stayed on disk.
  if (!rawText.trim() && existing) {
    throw new Error(
      `write_file with empty content only empties ${p}; it does not delete anything. ` +
        `To remove it, call delete_file: {"tool": "delete_file", "args": {"path": "${p}"}}.`,
    );
  }
  const text = unflattenEscapes(rawText);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  // Overwriting a long file with a short one usually means the model dropped
  // code it did not need to touch. Warn instead of trusting the rewrite.
  let shrinkWarning = '';
  const previous = await fs.readFile(abs, 'utf8').catch(() => null);
  if (previous !== null) {
    const oldLines = previous.split(/\r?\n/).length;
    const newLines = text.split(/\r?\n/).length;
    if (oldLines >= 20 && newLines < oldLines * 0.6) {
      shrinkWarning = `WARNING: ${p} had ${oldLines} lines and you just wrote ${newLines}. Check that you did not delete code that was needed.`;
    }
  }
  await fs.writeFile(abs, text, 'utf8');
  const lines = text.split(/\r?\n/).length;
  const problem = syntaxProblem(abs, path.extname(abs).toLowerCase(), text);
  return [
    `wrote ${p} (${lines} lines, ${Buffer.byteLength(content)} bytes) at ${abs}`,
    problem,
    shrinkWarning,
    'The file now really contains:',
    numbered(text),
    problem ? 'Fix this before you tell the user it is ready.' : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** Best-effort hint for an old_string that did not match: lines sharing its longest trimmed line. */
function nearestLines(text, oldString) {
  const keys = String(oldString)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 3)
    .sort((a, b) => b.length - a.length)
    .slice(0, 2);
  if (!keys.length) return '';
  const lines = text.split(/\r?\n/);
  const found = [];
  const related = (line, key) =>
    line.includes(key) ||
    key.includes(line) ||
    (line.length > 10 && key.includes(line.slice(0, 10))) ||
    (key.length > 10 && line.includes(key.slice(0, 10)));
  for (let i = 0; i < lines.length && found.length < 3; i++) {
    const line = lines[i].trim();
    if (line && keys.some((k) => related(line, k))) found.push(`${i + 1}: ${lines[i]}`);
  }
  return found.length
    ? `\nClosest lines in the file:\n${found.join('\n')}\nCopy one of these blocks exactly, including indentation.`
    : '';
}

async function editFile(args = {}) {
  const { path: p, old_string, new_string = '', replace_all = false } = args;
  if (!p || typeof old_string !== 'string' || !old_string.length) {
    const got = Object.keys(args);
    throw new Error(
      'edit_file needs "path", "old_string" and "new_string". Received: ' +
        (got.length ? got.join(', ') : 'nothing') +
        '. Example: {"tool": "edit_file", "args": {"path": "a.py", "old_string": "old line", "new_string": "new line"}}',
    );
  }
  const abs = await resolvePath(p, { write: true, tool: 'edit_file' });
  const text = await fs.readFile(abs, 'utf8');
  const count = text.split(old_string).length - 1;
  if (count === 0) {
    throw new Error(
      `old_string not found in ${p}. Read the file and copy the exact text, including indentation.` +
        nearestLines(text, old_string),
    );
  }
  if (count > 1 && !replace_all) {
    throw new Error(
      `old_string appears ${count} times in ${p}; add more context or pass replace_all: true`,
    );
  }
  // A model that is stuck sends the same text for both sides; that "succeeds"
  // but changes nothing, so the model then believes the file is fixed.
  if (old_string === new_string) {
    throw new Error(
      'old_string and new_string are identical, so nothing changed. Send the corrected text in "new_string", ' +
        'or use write_file with the full new content of the file.',
    );
  }
  const updated = replace_all
    ? text.split(old_string).join(new_string)
    : text.replace(old_string, () => new_string);
  await fs.writeFile(abs, updated, 'utf8');
  const problem = syntaxProblem(abs, path.extname(abs).toLowerCase(), updated);

  // Show the model the lines around the change, so it can see whether the file
  // really says what it meant (a small model otherwise assumes success).
  const at = updated.split(/\r?\n/).findIndex((l) => l.includes((new_string.split(/\r?\n/)[0] || '').trim()));
  const lineNo = at >= 0 ? Math.max(1, at + 1) : 1;
  return [
    `edited ${p} (${count} replacement${count > 1 ? 's' : ''})`,
    problem,
    `Lines ${lineNo}- around the change now read:`,
    numbered(updated, lineNo, lineNo + 12),
    problem ? 'Fix this before you tell the user it is ready.' : '',
  ]
    .filter(Boolean)
    .join('\n');
}

const TEXT_EXT = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.json', '.md', '.txt', '.html', '.css',
  '.scss', '.py', '.rb', '.go', '.rs', '.java', '.c', '.h', '.cpp', '.sh', '.yml', '.yaml',
  '.toml', '.ini', '.env', '.sql', '.php', '.vue', '.svelte', '.svg',
]);

async function searchText({ pattern, path: p = '.', flags = 'i' } = {}) {
  if (!pattern) throw new Error('pattern is required');
  const root = await resolvePath(p, { tool: 'search_text' });
  let re;
  try {
    re = new RegExp(pattern, flags);
  } catch (err) {
    throw new Error(`invalid regex: ${err.message}`);
  }
  const hits = [];
  async function walk(dir) {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (hits.length >= 80) return;
      if (entry.name.startsWith('.')) continue;
      if (IGNORE_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
        continue;
      }
      if (!TEXT_EXT.has(path.extname(entry.name).toLowerCase())) continue;
      const st = await fs.stat(full).catch(() => null);
      if (!st || st.size > 1_000_000) continue;
      const text = await fs.readFile(full, 'utf8').catch(() => '');
      if (!text) continue;
      const lines = text.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (re.test(lines[i])) {
          const rel = displayPath(full);
          hits.push(`${rel}:${i + 1}: ${lines[i].trim().slice(0, 200)}`);
          if (hits.length >= 80) return;
        }
      }
    }
  }
  await walk(root);
  return hits.length ? hits.join('\n') : `no matches for /${pattern}/`;
}

async function remember({ text } = {}) {
  const fact = await memory.remember(text);
  return `remembered #${fact.id}: ${fact.text}`;
}

async function recall({ query } = {}) {
  const facts = await memory.searchFacts(query || '', 6);
  return facts.length ? facts.map((f) => `- ${f}`).join('\n') : 'no relevant memory found';
}

async function runCommand({ command } = {}) {
  if (!config.allowShell) {
    throw new Error('run_command is disabled. Restart the agent with --shell to allow it.');
  }
  if (!command) throw new Error('command is required');
  try {
    const { stdout, stderr } = await execAsync(command, {
      cwd: config.workspace,
      timeout: 120_000,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
    });
    const out = `${stdout}${stderr}`.trim();
    return out || '(no output)';
  } catch (err) {
    const out = `${err.stdout || ''}${err.stderr || ''}`.trim();
    throw new Error(`command failed (exit ${err.code ?? '?'})\n${out || err.message}`);
  }
}

const HANDLERS = {
  list_dir: listDir,
  read_file: readFile,
  write_file: writeFile,
  delete_file: deleteFile,
  edit_file: editFile,
  search_text: searchText,
  remember,
  recall,
  run_command: runCommand,
};

const MAX_RESULT = 6000;

export async function runTool(name, args = {}) {
  const handler = HANDLERS[name];
  if (!handler) throw new Error(`unknown tool "${name}". Available: ${TOOL_NAMES.join(', ')}`);
  const result = await handler(args || {});
  const text = String(result ?? '');
  return text.length > MAX_RESULT ? `${text.slice(0, MAX_RESULT)}\n... (truncated)` : text;
}
