import { config } from './config.js';

let modelIds = null;

async function request(path, body, timeoutMs) {
  let res;
  try {
    res = await fetch(`${config.baseUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new Error(
      `Cannot reach LM Studio at ${config.baseUrl} (${err.message}).\n` +
        `Start the local server in LM Studio (Developer tab > Start Server) and load a model.`,
    );
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`LM Studio ${res.status} on ${path}: ${text.slice(0, 800)}`);
  }
  return res.json();
}

export async function listModels() {
  if (modelIds) return modelIds;
  let res;
  try {
    res = await fetch(`${config.baseUrl}/models`, { signal: AbortSignal.timeout(8000) });
  } catch (err) {
    throw new Error(
      `Cannot reach LM Studio at ${config.baseUrl} (${err.message}).\n` +
        `Open LM Studio > Developer > Start Server, and load the Qwen3 4B model.`,
    );
  }
  if (!res.ok) throw new Error(`LM Studio ${res.status} on /models`);
  const json = await res.json();
  modelIds = (json.data || []).map((m) => m.id);
  return modelIds;
}

/** Resolve chat + embedding model ids (honours AGENT_MODEL / EMBED_MODEL). */
export async function pickModels() {
  const ids = await listModels();
  const isEmbed = (id) => /embed|bge|minilm|e5-/i.test(id);
  const chatModels = ids.filter((id) => !isEmbed(id));
  const embedModels = ids.filter(isEmbed);

  config.model = ids.includes(config.model) ? config.model : chatModels[0] || '';
  config.embedModel = ids.includes(config.embedModel)
    ? config.embedModel
    : embedModels[0] || '';

  return { model: config.model, embedModel: config.embedModel, available: ids };
}

export async function chat(messages, { temperature, maxTokens } = {}) {
  if (!config.model) throw new Error('No chat model loaded in LM Studio.');
  const json = await request(
    '/chat/completions',
    {
      model: config.model,
      messages,
      temperature: temperature ?? config.temperature,
      max_tokens: maxTokens ?? config.maxTokens,
      stream: false,
    },
    300_000,
  );
  const raw = json?.choices?.[0]?.message?.content ?? '';
  // Qwen3 "thinking" builds wrap reasoning in  thinking...</think>; keep only the answer.
  return raw.replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '').trim();
}

export async function embed(inputs) {
  if (!config.embedModel) return [];
  const arr = Array.isArray(inputs) ? inputs : [inputs];
  const json = await request('/embeddings', { model: config.embedModel, input: arr }, 60_000);
  return (json.data || []).map((d) => d.embedding);
}
