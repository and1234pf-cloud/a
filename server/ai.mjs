// Client IA côté serveur (API compatible OpenAI Chat Completions).
// La clé n'est JAMAIS exposée au navigateur : seule la configuration (présence/modèle) est exposée.

const DEFAULT_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_MODEL = 'gpt-4o-mini';

export function aiSettings() {
  const apiKey = process.env.AI_API_KEY || process.env.OPENAI_API_KEY || '';
  const baseUrl = (process.env.AI_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const model = process.env.AI_MODEL || DEFAULT_MODEL;
  const configured = apiKey.trim().length > 0;
  let host = '';
  try { host = new URL(baseUrl).host; } catch { host = 'personnalisé'; }
  return {
    configured,
    model,
    host,
    provider: 'openai-compatible',
    info: configured
      ? `IA connectée (${model} via ${host})`
      : 'Aucune clé IA configurée : le moteur local intégré est utilisé.',
  };
}

export function aiAvailable() {
  return aiSettings().configured;
}

function parseJsonLoose(text) {
  if (!text) throw new Error('Réponse vide du modèle');
  let cleaned = text.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)```$/m.exec(cleaned);
  if (fence) cleaned = fence[1].trim();
  const start = cleaned.indexOf('{');
  const startArr = cleaned.indexOf('[');
  const first = start === -1 ? startArr : (startArr === -1 ? start : Math.min(start, startArr));
  const end = Math.max(cleaned.lastIndexOf('}'), cleaned.lastIndexOf(']'));
  if (first === -1 || end === -1) throw new Error('Réponse non JSON');
  const slice = cleaned.slice(first, end + 1);
  try {
    return JSON.parse(slice);
  } catch (err) {
    // dernier recours : retirer les virgules finales
    return JSON.parse(slice.replace(/,\s*([}\]])/g, '$1'));
  }
}

/**
 * Appel chat completions. Lève une erreur explicite si l'IA n'est pas configurée.
 */
export async function chat({ system, user, temperature = 0.5, maxTokens = 4000, json = false, timeoutMs = 60000 }) {
  const s = aiSettings();
  if (!s.configured) {
    const err = new Error('AI_NOT_CONFIGURED');
    err.code = 'AI_NOT_CONFIGURED';
    throw err;
  }
  const apiKey = process.env.AI_API_KEY || process.env.OPENAI_API_KEY;
  const baseUrl = (process.env.AI_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const body = {
    model: s.model,
    temperature,
    max_tokens: maxTokens,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
  };
  if (json) body.response_format = { type: 'json_object' };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.text()).slice(0, 500); } catch { /* ignore */ }
      const error = new Error(`Erreur API IA (HTTP ${res.status}) ${detail}`.trim());
      error.code = 'AI_PROVIDER_ERROR';
      error.status = res.status;
      throw error;
    }
    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content;
    if (!content) {
      const error = new Error('Réponse IA vide');
      error.code = 'AI_EMPTY_RESPONSE';
      throw error;
    }
    return content;
  } finally {
    clearTimeout(timer);
  }
}

export async function chatJSON(options) {
  const text = await chat({ ...options, json: true });
  return parseJsonLoose(text);
}
