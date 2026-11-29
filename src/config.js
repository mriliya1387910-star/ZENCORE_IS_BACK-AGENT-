import path from 'node:path';
import fsSync from 'node:fs';

// Minimal .env loader (no dependencies): KEY=VALUE lines, # comments.
// Real values already in the environment always win.
try {
  const envPath = path.join(process.cwd(), '.env');
  if (fsSync.existsSync(envPath)) {
    for (const line of fsSync.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const m = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
      if (!m) continue;
      let value = m[2].trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (process.env[m[1]] === undefined) process.env[m[1]] = value;
    }
  }
} catch {
  // a broken .env must not stop the agent
}

const args = process.argv.slice(2);

export const config = {
  // LM Studio exposes an OpenAI-compatible server on this port by default.
  baseUrl: (process.env.LMSTUDIO_URL || 'http://127.0.0.1:1234/v1').replace(/\/+$/, ''),
  // Empty = auto-detect from /v1/models at startup.
  model: process.env.AGENT_MODEL || '',
  embedModel: process.env.EMBED_MODEL || '',

  workspace: process.cwd(),
  // AGENT_HOME lets you keep memory/session somewhere else (tests, several projects).
  memoryDir: process.env.AGENT_HOME
    ? path.resolve(process.env.AGENT_HOME)
    : path.join(process.cwd(), '.zencore'),

  temperature: Number(process.env.AGENT_TEMP ?? 0.2),
  maxTokens: Number(process.env.AGENT_MAX_TOKENS ?? 900),
  maxSteps: Number(process.env.AGENT_MAX_STEPS ?? 12),
  historyLimit: Number(process.env.AGENT_HISTORY ?? 10),

  // Tools that can touch the shell are opt-in.
  allowShell: args.includes('--shell'),
  // Reaching outside the workspace is opt-in and still asks permission each time.
  allowFullAccess: args.includes('--full-access') || process.env.AGENT_FULL_ACCESS === '1',
  // Start with an empty conversation (long-term memory is kept).
  freshSession: args.includes('--fresh'),
};
