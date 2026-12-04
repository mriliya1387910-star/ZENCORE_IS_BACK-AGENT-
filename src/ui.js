// Terminal skin for ZENCORE: green-on-black, boot intro, animated face.
// (Visual port of "THE NEW UI" reference.)

const tty = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;

const paint = (code) => (s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : String(s));

export const c = {
  green: paint('38;2;0;255;156'),
  dim: paint('38;2;0;140;96'),
  fade: paint('38;2;0;80;56'),
  red: paint('38;2;255;72;96'),
  yellow: paint('38;2;255;208;80'),
  bold: paint('1'),
  panel: paint('48;2;0;26;20;38;2;0;255;156'),
};

const ESC = /\x1b\[[0-9;]*m/g;
const plain = (s) => String(s).replace(ESC, '');
const len = (s) => plain(s).length;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const digits = (n) => Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join('');

export function cols() {
  return Math.min(100, Math.max(38, process.stdout.columns || 80));
}

export function clearScreen() {
  if (tty) process.stdout.write('\x1b[2J\x1b[H');
}

export function pad(text, width) {
  const s = String(text);
  return s + ' '.repeat(Math.max(0, width - len(s)));
}

/** Trim a string to `width` visible characters. */
export function fit(text, width) {
  const s = String(text);
  return len(s) > width ? `${plain(s).slice(0, Math.max(0, width - 1))}…` : s;
}

/** Break plain text into rows no wider than `width` visible characters. */
export function wrapText(text, width) {
  const limit = Math.max(1, width);
  const words = String(text).replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const rows = [];
  let row = '';
  for (const word of words) {
    let rest = word;
    while (len(rest) > limit) {
      if (row) {
        rows.push(row);
        row = '';
      }
      rows.push(rest.slice(0, limit));
      rest = rest.slice(limit);
    }
    if (!rest) continue;
    if (!row) row = rest;
    else if (len(row) + 1 + len(rest) <= limit) row += ` ${rest}`;
    else {
      rows.push(row);
      row = rest;
    }
  }
  if (row) rows.push(row);
  return rows;
}

/* ---------------------------------------------------------------- face ---- */

const FACES = {
  normal: ['( ◉_◉ )', '( ◎_◎ )'],
  thinking: ['( ◉_◉ )', '( ◉_◉ ).', '( ◉_◉ )..', '( ◉_◉ )...'],
  cool: ['( 😎_😎 )', '( 😎‿😎 )'],
  scanner: ['[▬◉▬▬▬]', '[▬▬◉▬▬]', '[▬▬▬◉▬]', '[▬▬▬▬◉]'],
};

export function face(mood = 'normal', frame = 0) {
  const arr = FACES[mood] || FACES.normal;
  return arr[frame % arr.length];
}

/**
 * A single self-erasing line that animates the face while the model works.
 * Only safe to run while no readline question is waiting for input.
 */
export function createFaceLine() {
  let timer = null;
  let frame = 0;
  let mood = 'thinking';

  const draw = () => {
    if (!tty) return;
    const line = `  ${c.dim(face(mood, frame))}  ${c.fade('working…')}`;
    process.stdout.write(`\r\x1b[2K${fit(line, cols())}`);
    frame++;
  };

  const onResize = () => {
    if (!timer) return;
    process.stdout.write('\r\x1b[2K');
    draw();
  };

  return {
    start(next = 'thinking') {
      if (timer || !tty) return;
      mood = next;
      frame = 0;
      draw();
      timer = setInterval(draw, 400);
      process.stdout.on('resize', onResize);
    },
    set(next) {
      mood = next;
      draw();
    },
    stop() {
      if (!timer) return;
      clearInterval(timer);
      timer = null;
      process.stdout.off('resize', onResize);
      if (tty) process.stdout.write('\r\x1b[2K');
    },
  };
}

/* ---------------------------------------------------------------- boot ---- */

export async function boot() {
  if (!tty) return;

  const frames = [
    'INITIALIZING ZENCORE CORE...',
    'LOADING NEURAL MODULES',
    'CONNECTING AI NODE',
    'AUTH SYSTEM ONLINE',
    '',
    'Booting',
    digits(7),
    `(${digits(6)}`,
    `( ${digits(5)}`,
    `( ◉${digits(4)}`,
    `( ◉_${digits(3)}`,
    `( ◉_◉${digits(2)}`,
    `( ◉_◉ ${digits(1)}`,
    '( ◉_◉ )',
  ];

  const rows = Math.max(1, Math.floor((process.stdout.rows || 24) / 2) - 2);

  for (const text of frames) {
    const line = ' '.repeat(Math.max(0, Math.floor((cols() - len(text)) / 2))) + text;
    process.stdout.write(`\x1b[2J\x1b[H${'\n'.repeat(rows)}${c.green(line)}`);
    await sleep(450);
  }
  await sleep(600);
  clearScreen();
}

/* -------------------------------------------------------------- header ---- */

export function header({ model, embed, folder, facts, shell, state = 'READY' }) {
  const W = cols();
  const inner = W - 2;
  const narrow = W < 64;

  const left = narrow ? 'ZENCORE V.1' : 'ZENCORE V.1 · LOCAL AGENT';
  const faceText = narrow ? '' : '( ◉_◉ )';
  const right = `[ ${state} ]`;

  const room = inner - len(left) - len(faceText) - len(right) - 2;
  const padL = Math.max(1, Math.floor(room / 2));
  const padR = Math.max(1, room - padL);

  const top = `╔${'═'.repeat(inner)}╗`;
  const info = fit(
    `${model} · folder ${folder} · ${facts} facts · shell ${shell ? 'on' : 'off'}`,
    inner - 2,
  );

  const lines = [
    c.green(top),
    c.green('║ ') + c.bold(left) +
      (faceText ? ' '.repeat(padL) + c.green(faceText) + ' '.repeat(padR) : ' '.repeat(Math.max(1, room))) +
      c.green(right) + c.green(' ║'),
    c.green(`╠${'═'.repeat(inner)}╣`),
    c.green('║ ') + c.dim(pad(info, inner - 2)) + c.green(' ║'),
    c.green(`╚${'═'.repeat(inner)}╝`),
  ];
  console.log(`\n${lines.join('\n')}`);
}

export function statusBar({ model, facts, shell, state = 'READY' }) {
  const dot = state === 'READY' ? c.green('●') : c.yellow('●');
  const bits = [
    `${dot} ${state}`,
    c.dim(model),
    c.dim(`${facts} facts`),
    c.dim(`shell ${shell ? 'on' : 'off'}`),
  ];
  console.log(`  ${fit(bits.join(c.fade('   ·   ')), cols() - 2)}`);
}

/* ----------------------------------------------------------- chat lines ---- */

export function userLine(text) {
  console.log(`\n${c.green('you ›')} ${text}`);
}

export function agentLine(text) {
  const body = String(text).replace(/\s+$/, '');
  if (!body.trim()) return;
  const indent = ' '.repeat(10);
  const width = Math.max(20, cols() - 10);
  const rows = [];
  for (const para of body.split(/\r?\n/)) {
    if (!para.trim()) rows.push('');
    else rows.push(...wrapText(para, width));
  }
  console.log('');
  rows.forEach((row, i) => {
    console.log(i === 0 ? `${c.bold(c.green('ZENCORE ›'))} ${row}` : `${indent}${row}`);
  });
  console.log('');
}

export function toolLine({ tool, args, result, error }) {
  const W = cols();
  const argText = Object.entries(args || {})
    .map(([k, v]) => `${k}=${typeof v === 'string' ? JSON.stringify(v.slice(0, 60)) : JSON.stringify(v)}`)
    .join(' ');
  console.log(`  ${c.green('⚙')} ${c.green(tool)} ${c.fade(fit(argText, Math.max(10, W - 8)))}`);

  const flat = String(result ?? '').replace(/\s*\n\s*/g, ' ⏎ ').trim();
  if (!flat) return;
  const rows = wrapText(flat, Math.max(20, W - 4));
  const shown = rows.slice(0, 4);
  if (rows.length > shown.length) shown[shown.length - 1] = `${shown[shown.length - 1]} …`;
  for (const row of shown) console.log(`    ${error ? c.red(row) : c.dim(row)}`);
}

export function note(text) {
  for (const row of wrapText(text, cols() - 2)) console.log(c.dim(`  ${row}`));
}

export function warn(text) {
  for (const row of wrapText(text, cols() - 2)) console.log(c.yellow(`  ${row}`));
}

export function error(text) {
  const rows = wrapText(text, cols() - 4);
  if (!rows.length) return console.log('');
  console.log('');
  rows.forEach((row, i) => console.log(i === 0 ? `  ${c.red('■')} ${c.red(row)}` : `    ${c.red(row)}`));
  console.log('');
}

export function rule(label = '') {
  const W = cols();
  if (!label) return console.log(c.fade('─'.repeat(W)));
  const head = ` ${label} `;
  console.log(c.fade(`${head}${'─'.repeat(Math.max(0, W - len(head)))}`));
}
