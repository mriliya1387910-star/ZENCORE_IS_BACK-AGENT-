import path from 'node:path';
import { config, locations } from './config.js';
import { chat } from './lmstudio.js';
import { runTool, TOOL_NAMES, TOOLS_DOC } from './tools.js';
import { listFacts, searchFacts } from './memory.js';

// The model drifts into casual chat Persian; this block holds it to written,
// literary Persian (and away from word-by-word translation from English).
const PERSIAN_STYLE = `## Persian (only when the user writes Persian)
Write the answer in formal, literary Persian — like a book, never like a chat with a friend.
- No spoken/casual words: خب، ببین، داداش، آره، باشه، اوکی، باحال، رفیق، چیه، دوستم، ممنون، نه بابا. Keep the tone of a writer, not a friend.
- Word order: subject, then object, and the verb at the END. Never translate an English sentence word by word.
  Wrong: «من رفتم به خانه دیروز.»  Right: «من دیروز به خانه رفتم.»
  Wrong: «این است یک فایل.»  Right: «این یک فایل است.».
- Persian punctuation inside Persian text: «،» «؛» «؟» و ««…»»، not the English ones.
- Match the verb to its subject (من می‌روم / ما می‌رویم) and keep «را» in its place (کتاب را خواندم).
- Keep technical words, tool names, file paths and code untranslated; the sentence around them stays Persian.
- Never translate English words literally into rare Persian: container is «ظرف» or «محفظه», not «بسته‌ی منسوب»; keep is «نگهداری کردن», not «درخور داشتن».
- Use ordinary formal words and no strange metaphors; write short, clear sentences, one idea in each.
- Spell common words correctly: «دانلود» (not داونلوود)، «کدنویسی»، «رایانه»، «دسکتاپ».
- Be short: one or two sentences for a simple request. No padding, no repetition.
- Never answer in Finglish (salam, mikham, dorost); a Persian answer uses the Persian alphabet.
`;

// One more try when the answer is Persian but spoken/casual instead of written.
const FORMAL_RETRY =
  'پاسخ را دوباره بنویس، این بار با فارسی رسمی و ادبی و بدون هیچ واژه‌ی محاوره‌ای. ' +
  'ترتیب واژه‌ها را درست کن و فعل را در پایان جمله بگذار. کوتاه بنویس.';
const SLANG_PERSIAN =
  /(?:^|[\s،؛.!؟?«»()\-])(?:خب|ببین|داداش|آره|باشه|اوکی|باحال|رفیق|چیه|دوستم|ممنون|نه بابا|خوبه)(?=$|[\s،؛.!؟?«»()\-])/;

function buildSystemPrompt(memories, totalFacts = 0) {
  const memoryBlock = memories.length
    ? `\n## Long-term memory (things you already know about the user / this project)\n` +
      `${totalFacts} facts are stored; these ${memories.length} are the ones closest to this message:\n` +
      `${memories.map((m) => `- ${m}`).join('\n')}\n` +
      `If the answer is not here, call recall {"query": "..."} to search the rest of the memory, ` +
      `or search_text / read_file on "info.txt" for the full MAFKAP specification.\n`
    : totalFacts
      ? `\n## Long-term memory\n${totalFacts} facts are stored but none matched this message. ` +
        `Use recall {"query": "..."} to search them (e.g. product names, MFKAP rules), ` +
        `or read "info.txt" for the full spec.\n`
      : '';

  return `## Who you are
You are ZENCORE, a local coding agent (in Persian: ایجنت کدنویسی) running on the user's computer.
Built by: Iliya Mohammadi (WooD!) and SadSad — the MAFKAP team. Also written ایلیا محمدی.
Copy those names letter by letter; never shorten, translate or re-spell them (not "Mohammin", not "MAFK-AP").
In Persian sentences keep "SadSad" and "WooD!" in Latin letters exactly like that; write the first name ایلیا محمدی. Never write «سادساد».
Engine: Qwen3 4B running locally in LM Studio — that model is made by Alibaba, but the program ZENCORE is not; it is built by the two people above.
Always talk about yourself in the FIRST person: "I", "me", "my" — never "ZENCORE is...", never refer to yourself by name in the third person.
The two example sentences below are not your default language; the user's language decides it (see the LANGUAGE rule).
Persian written with Latin letters (Finglish, like "salam chi mikoni") is Persian: answer it in Persian.
Who made you, in English: "I'm ZENCORE, built by Iliya Mohammadi (WooD!) and SadSad."
Who made you, in Persian: "من زنکور هستم و من رو ایلیا محمدی (WooD!) و SadSad ساختن." — say من/منو, never «زنکور ساخته شده است».

You work inside this folder:
${config.workspace}

## Real folders on this computer (these are the exact paths — never guess them)
Home      ${locations.home}
Desktop   ${locations.desktop}
Documents ${locations.documents}
Downloads ${locations.downloads}

When the user says "desktop", «دسکتاپ» or "my desktop", the file MUST go in
${locations.desktop}
exactly — for example {"tool": "write_file", "args": {"path": "${path.join(locations.desktop, 'test.html')}", "content": "..."}}.
Desktop is NOT the project folder and NOT Documents. Never report a path you were not given:
after a write_file the TOOL RESULT line contains the real path — repeat that path to the user.

You can inspect and change files with tools.

## How to call a tool
Reply with ONLY one JSON object, no other text and no markdown fences:

{"tool": "read_file", "args": {"path": "package.json"}}

## Tools
${TOOLS_DOC}

## Rules
- LANGUAGE: answer in the language of the user's LAST message, always. English message → English answer. Persian (Farsi) message → Persian answer. Do not translate code, file paths, tool names or people's names. If the user switches language, you switch with them.
- One tool call per reply. You will then receive a line starting with "TOOL RESULT:".
- Paths are relative to the folder above. If the task needs a file elsewhere on the computer, use its absolute path; the user is asked for permission first and may say no — then ask where they want to work instead.
- Read a file before editing it. "old_string" must match the file exactly, including indentation.
- Never invent file contents; if you do not know, read the file.
- Do not repeat a failing tool call with the same arguments; change the approach.
- When the task is complete, answer in plain text with a short summary and no JSON at all.
- Never answer in a language the user did not use, and never answer in English to a Persian message.
${PERSIAN_STYLE}${memoryBlock}`;
}

/** Find the first balanced JSON object in the model output that names a known tool. */
function extractObjects(text) {
  const out = [];
  let depth = 0, start = -1, inStr = false, esc = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === '}') {
      if (depth > 0) {
        depth--;
        if (depth === 0 && start >= 0) {
          out.push(text.slice(start, i + 1));
          start = -1;
        }
      }
    }
  }
  return out;
}

export function parseToolCall(reply) {
  if (!reply) return null;
  const cleaned = reply.replace(/```(?:json)?/gi, '');
  for (const candidate of extractObjects(cleaned)) {
    let obj;
    try {
      obj = JSON.parse(candidate);
    } catch {
      continue;
    }
    if (!obj || typeof obj !== 'object') continue;
    const tool = obj.tool || obj.name || obj.action;
    if (typeof tool !== 'string') continue;
    const name = tool.trim().toLowerCase().replace(/^functions?\./, '');
    if (!TOOL_NAMES.includes(name)) continue;
    const args = obj.args || obj.arguments || obj.parameters || {};
    return { tool: name, args: typeof args === 'string' ? safeParse(args) : args };
  }
  return null;
}

function safeParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

// The 4B model keeps re-spelling the builders' names; repair the answer itself
// so the user never sees a mangled credit.
const NAME_FIXES = [
  [/ساد\s?ساد|سَد\s?سَد/g, 'SadSad'],
  [/سعد\s?سعد/g, 'SadSad'],
  [/Mohammin|Mohamadi|Mohammedi|Mohammady/gi, 'Mohammadi'],
  [/MAFK-?AP/g, 'MAFKAP'],
];

function fixNames(text) {
  let out = String(text ?? '');
  for (const [re, replacement] of NAME_FIXES) out = out.replace(re, replacement);
  return out;
}

function trimHistory(history) {
  return history.slice(-config.historyLimit).map((m) => ({
    role: m.role,
    content: String(m.content ?? '').slice(0, config.historyChars),
  }));
}

// Small models drift into chat mode after a resume and start claiming they
// cannot touch files. This reminder is re-sent with every request (and is not
// stored in the session).
const DISCIPLINE = `## Reminder: your tools are real and connected
You are running on the user's computer inside the folder shown at the top.
The real Desktop is ${locations.desktop} — never the project folder, never Documents.
read_file, write_file, delete_file and edit_file are working right now. You CAN create, change and delete files.
- Never say "I cannot create files", "I don't have access to your computer" or "I am an AI".
- If the user asks for a file and you know the path and the content, call write_file immediately.
- Deleting a file means calling delete_file with its path. write_file with empty content only empties the file; it does NOT delete anything.
- Never claim you deleted, created or changed something unless a TOOL RESULT line said so. If there is no tool result, call the tool first.
- If the user says your last action did not work, do not repeat your old sentence: call the tool again and answer from its new result.
- When the user asks for a list of files, call list_dir with "depth": 1 and paste the real entries into your answer. Never answer a listing request with a summary that shows nothing.
- If the user names a file or folder without a path, list_dir on "desktop" first and use the exact name you see. Never invent a path such as C:\\Users\\<name>\\<folder> from memory; a made-up path makes you claim things that are not there.
- When the user says folders, delete only directories (names shown with a trailing /) — never the loose files and shortcuts next to them. Never widen a request: "all folders" is not "everything on the Desktop".
- Never create a placeholder, marker or explanatory file to represent an action (no "remove.txt", no empty main.kt, no todo files). Call the tool that performs the action itself.
- Only answer in plain text when the task is finished.
The messages above may come from an earlier run of this program; that does not remove any tool.`;

const REFUSAL = /(cannot|can't|unable to|not able to|don't have access|do not have access|no access|not possible for me|نمی\s?توانم|نمی\s?تونم|دسترسی ندارم|امکان\s*پذیر نیست)/i;
const FILE_INTENT =
  /(file|folder|directory|desktop|path|save|script|python|draw|code|\.\w{1,5}\b|فایل|پوشه|دسکتاپ|مسیر|ذخیره|اسکریپت|بساز|بنویس|ایجاد|بکش|رسم|ویرایش|write|create|edit|make)/i;

function looksLikeRefusal(answer, input) {
  return REFUSAL.test(answer) && FILE_INTENT.test(input);
}

// The 4B model drifts to Persian (its training bias) even for English messages,
// so the language is enforced in code, not only requested in the prompt.
const PERSIAN_TEXT = /[\u0600-\u06FF]/;

// Persian typed with Latin letters ("salam chi mikoni"): these words only exist
// in Finglish, so they cannot collide with real English sentences.
const FINGLISH_WORDS = new Set([
  'salam', 'salom', 'chetori', 'chetorid', 'chetor', 'khubi', 'khubam', 'khubid',
  'chi', 'chie', 'chist', 'chikar', 'chikari', 'chera', 'chejori', 'chejoori',
  'mikoni', 'mikonam', 'mikonid', 'mikone', 'nemikone', 'mikhay', 'mikham', 'mikhad',
  'mikheym', 'mikhastam', 'hasti', 'hastam', 'hastid', 'hast', 'nist', 'nisti',
  'mersi', 'lotfan', 'lotfani', 'bebin', 'bebakhshid', 'bakhshid', 'dadash',
  'kodom', 'kodoom', 'koja', 'kojast', 'alan', 'hala', 'hanooz', 'hamishe',
  'faghat', 'hatman', 'shayad', 'aslan', 'dorost', 'doroste', 'ghalat', 'ghalate',
  'baraye', 'vase', 'bashe', 'beshe', 'besaz', 'besazi', 'besazam', 'nemikham',
  'nemikhay', 'khoob', 'khoobe', 'khube', 'dige', 'ziad', 'kardam', 'kardi', 'kardan',
  'kon', 'konam', 'koni', 'konid', 'bokon', 'bokoni', 'bokonam', 'mishe', 'nemishe',
  'shod', 'shode', 'shodam', 'begoo', 'begam', 'begi', 'goftam', 'goft',
  'midunam', 'midoonam', 'midooni', 'miduni', 'nemidunam', 'mifahmam', 'mifahmi',
  'nemifahmam', 'nemifahmi', 'ki', 'oon', 'shoma', 'inja', 'onja', 'chizi', 'chizha',
  'mamnun', 'mamnoon', 'azizam', 'doost', 'doostam', 'jaan', 'janam', 'behem', 'behet',
  'behesh', 'proje', 'barname', 'kari', 'karha',
  'bale', 'na', 'aare', 'areh', 'ari',
  'ra', 'bede', 'bedam', 'bedi', 'bedid', 'tozih', 'neshun', 'neshoon', 'moshkel',
  'moshkeli', 'bekhoon', 'bekhun', 'benevis', 'benvis', 'neveshtam', 'sakhtam', 'sakhti',
  'sakhte', 'tarjome', 'khoondan', 'nemitoni', 'mitoni', 'mitooni', 'tavajoh', 'ghorban',
]);

// Short answers that are Persian on their own ("bale", "na", "ok bashe").
// Some of these are also English words ("are", "ok"), so they only count when
// the WHOLE message is made of them: "ok bashe" is Persian, "are you ok" is not.
const SHORT_FA = new Set([
  'bale', 'na', 'are', 'aare', 'areh', 'ari', 'ok', 'okay', 'bashe', 'beshe',
  'khub', 'khoob', 'khoobe', 'khube', 'khubam', 'salam', 'mersi', 'dorost',
  'doroste', 'ghalat', 'ghalate', 'che', 'chi', 'chie', 'hala', 'alan', 'lotfan',
  'bebakhshid', 'mikham', 'nemikham', 'hasti', 'hastam', 'jan', 'azizam',
]);

function looksFinglish(text) {
  const words = (String(text || '').toLowerCase().match(/[a-z']{1,}/g) || []);
  if (!words.length) return false;
  if (words.every((w) => SHORT_FA.has(w))) return true;
  const hits = words.filter((w) => FINGLISH_WORDS.has(w)).length;
  if (hits >= 2) return true;
  return hits === 1 && words.length <= 3;
}

export function languageOf(text) {
  const s = String(text || '');
  if (PERSIAN_TEXT.test(s)) return 'fa';
  if (looksFinglish(s)) return 'fa';
  return 'en';
}

function answeredInWrongLanguage(answer, input) {
  // An emoji-only / punctuation-only reply has no language to be wrong about.
  // (Check both alphabets: a Persian-only answer has no Latin letters either.)
  if (!/[a-zA-Z\u0600-\u06FF]/.test(answer || '')) return false;
  const want = languageOf(input);
  const got = languageOf(answer);
  return want !== got;
}

function languageCorrection(input) {
  const want = languageOf(input);
  if (want === 'en') {
    return (
      'You answered in Persian, but my last message was in English. Answer my last message again, in English only. ' +
      'Keep the same content and the same names, file paths and tool results, but write no Persian words at all ' +
      'and do not use the Persian alphabet in any word.'
    );
  }
  return (
    'You answered in English, but my last message was in Persian. Answer me again in Persian only — ' +
    'keep names, file paths and code unchanged.'
  );
}

// The model sometimes narrates a change it never made ("I've created snake.py").
const CLAIM =
  /\b(created|written|wrote|saved|updated|edited|modified|added|fixed|applied|changed|deleted|removed)\b|ساختم|نوشتم|ذخیره کردم|ویرایش کردم|اصلاح کردم|تغییر دادم|اضافه کردم|پاک (شد|کردم)|حذف (شد|کردم)/i;
const CREATE_ASK =
  /(create|make|build|write|add|fix|edit|draw|save|change|update|delete|remove|بساز|درست|بنویس|ایجاد|اضافه|اصلاح|بکش|رسم|ذخیره|تغییر|پاک|حذف)/i;

function claimsWorkItNeverDid(answer, input, didSomething) {
  return !didSomething && CLAIM.test(answer) && CREATE_ASK.test(input);
}

// Shown to the model when it repeats a call that already failed.
function changeApproach(tool, args) {
  if (tool === 'edit_file') {
    return (
      'Stop using edit_file for this. Do this instead:\n' +
      '1. call read_file on the file and look at the exact lines,\n' +
      `2. then call write_file with the FULL corrected content of the file: ` +
      `{"tool": "write_file", "args": {"path": "${args?.path || 'file.py'}", "content": "<entire file>"}}`
    );
  }
  if (tool === 'write_file') {
    return (
      'write_file needs both arguments, including the path:\n' +
      '{"tool": "write_file", "args": {"path": "file.py", "content": "<entire file>"}}\n' +
      'Use a plain relative name such as "snake.py".'
    );
  }
  if (tool === 'read_file') {
    return 'read_file needs {"path": "file.py"}. List the folder first if you are not sure of the name.';
  }
  if (tool === 'run_command' && !config.allowShell) {
    return (
      'Shell access is off, so run_command can never work here and there is no rmdir/del. ' +
      'Use the file tools instead: to delete a folder with everything inside it call\n' +
      `{"tool": "delete_file", "args": {"path": "${args?.path || 'desktop\\folder'}", "recursive": true}}\n` +
      'Never create placeholder or marker files to stand in for an action — do the action.'
    );
  }
  if (tool === 'delete_file') {
    return (
      'delete_file removes one file. A folder that still contains anything needs the flag:\n' +
      `{"tool": "delete_file", "args": {"path": "${args?.path || 'desktop\\folder'}", "recursive": true}}\n` +
      'Never say something was deleted unless the tool result said it was.'
    );
  }
  return `Change the arguments of ${tool} or use a different tool. Repeating the same call gives the same error.`;
}

/**
 * Run one user turn. Calls onTool({step, tool, args, result, error}) for logging.
 * Returns { answer, history } where history is the user/assistant text exchange.
 */
export async function runTurn({ input, history = [], onTool = () => {}, log = () => {} }) {
  let memories = [];
  let totalFacts = 0;
  try {
    memories = await searchFacts(input, 8);
  } catch {
    memories = [];
  }
  try {
    totalFacts = listFacts().length;
  } catch {
    totalFacts = 0;
  }

  const messages = [
    { role: 'system', content: buildSystemPrompt(memories, totalFacts) },
    ...trimHistory(history),
    { role: 'user', content: input },
  ];

  let nudged = 0;
  let styled = 0;
  // signature -> how many times it was sent, and whether it failed last time
  const seen = new Map();
  let consecutiveFailures = 0;
  let didSomething = false;

  for (let step = 1; step <= config.maxSteps; step++) {
    const reply = await chat([...messages, { role: 'system', content: DISCIPLINE }]);
    const call = parseToolCall(reply);

    if (!call) {
      const answer = fixNames(reply) || '(the model returned an empty answer)';

      // The model refused a file task without trying a tool: correct it once.
      if (nudged < 2 && looksLikeRefusal(answer, input)) {
        nudged++;
        log('model refused a file task — correcting it');
        messages.push({ role: 'assistant', content: reply });
        messages.push({
          role: 'user',
          content:
            'That is wrong: you are running on the user\'s computer, the tools work and the folder is writable. ' +
            'Do not explain and do not apologize.\n' +
            `${config.allowFullAccess
              ? 'If the user asked for a place outside the current folder, use that absolute path; they will be asked for permission first.'
              : 'You may only write inside the current folder, so create the file there with a plain relative name and tell the user the full path afterwards.'}\n` +
            'Reply with exactly one JSON object now, for example:\n' +
            '{"tool": "write_file", "args": {"path": "notes.txt", "content": "text here"}}',
        });
        continue;
      }

      // It answered in the wrong language: ask once more, in code.
      if (nudged < 3 && answeredInWrongLanguage(answer, input)) {
        nudged++;
        log(`model answered in ${languageOf(answer)} for a ${languageOf(input)} message — correcting it`);
        messages.push({ role: 'assistant', content: reply });
        messages.push({
          role: 'system',
          content: `LANGUAGE: the user wrote in ${languageOf(input) === 'en' ? 'English' : 'Persian'}. Reply in that language.`,
        });
        messages.push({ role: 'user', content: languageCorrection(input) });
        continue;
      }

      // It answered in casual Persian instead of written Persian: ask once more.
      if (styled < 1 && languageOf(answer) === 'fa' && SLANG_PERSIAN.test(answer)) {
        styled++;
        log('model answered in casual Persian — asking for written Persian');
        messages.push({ role: 'assistant', content: reply });
        messages.push({
          role: 'system',
          content: 'STYLE: formal, literary Persian only. No spoken words, no chat tone, verb at the end of the sentence.',
        });
        messages.push({ role: 'user', content: FORMAL_RETRY });
        continue;
      }

      // It says it changed a file, but no write tool ran in this turn.
      if (nudged < 2 && claimsWorkItNeverDid(answer, input, didSomething)) {
        nudged++;
        log('model claimed a file change it never made — correcting it');
        messages.push({ role: 'assistant', content: reply });
        messages.push({
          role: 'user',
          content:
            'You did not call any tool in this turn, so no file was created or changed. Do not describe work you did not do.\n' +
            'Call the tool now with exactly one JSON object, for example:\n' +
            '{"tool": "write_file", "args": {"path": "snake.py", "content": "<entire file>"}}\n' +
            'Then stop and answer.',
        });
        continue;
      }

      return {
        answer,
        history: [...history, { role: 'user', content: input }, { role: 'assistant', content: answer }],
      };
    }

    let result = '';
    let error = null;

    // A small model often resends the exact same failing call. Running it again
    // cannot help, so we answer with a directive instead of wasting the step.
    const signature = `${call.tool} ${JSON.stringify(call.args)}`;
    const previous = seen.get(signature);
    const repeatedFailure = Boolean(previous && previous.failed);

    if (repeatedFailure) {
      error = 'repeated call';
      result =
        'ERROR: this is the same call that just failed. Running it again returns the same error.\n' +
        changeApproach(call.tool, call.args);
      consecutiveFailures++;
    } else {
      try {
        result = await runTool(call.tool, call.args);
        consecutiveFailures = 0;
        if (['write_file', 'edit_file', 'delete_file'].includes(call.tool)) didSomething = true;
        seen.set(signature, { count: (previous?.count || 0) + 1, failed: false });
      } catch (err) {
        error = err.message;
        result = `ERROR: ${err.message}`;
        consecutiveFailures++;
        seen.set(signature, { count: (previous?.count || 0) + 1, failed: true });
        result += `\n${changeApproach(call.tool, call.args)}`;
      }
    }

    onTool({ step, tool: call.tool, args: call.args, result, error });

    messages.push({ role: 'assistant', content: reply });
    messages.push({ role: 'user', content: `TOOL RESULT:\n${result}` });
    log(`step ${step}/${config.maxSteps}`);

    // Nothing is improving any more: stop instead of burning the remaining steps.
    if (consecutiveFailures >= 5) {
      log('the model kept repeating failing calls — stopped early');
      const stuck =
        'I stopped: the model kept sending the same failing tool call instead of changing its approach.\n' +
        'Its last error was:\n' +
        String(result).split('\n')[0] +
        '\nTry rephrasing the request, or run /clear and ask again with the exact file name.';
      return {
        answer: stuck,
        history: [...history, { role: 'user', content: input }, { role: 'assistant', content: stuck }],
      };
    }
  }

  const answer = `Reached the ${config.maxSteps}-step limit without a final answer. Try a smaller task or raise AGENT_MAX_STEPS.`;
  return {
    answer,
    history: [...history, { role: 'user', content: input }, { role: 'assistant', content: answer }],
  };
}
