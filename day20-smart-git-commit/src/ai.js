'use strict';
const { clean, validate, TYPES } = require('./message');

class AiError extends Error {}

const SYSTEM = `You write git commit messages in the Conventional Commits format.
Output ONLY the commit message, no code fences, no commentary.
Format: "<type>(<optional scope>): <imperative description>" (max 72 chars, lowercase, no trailing period).
Allowed types: ${TYPES.join(', ')}.
If the change is non-trivial, add a blank line and a short body (wrap at 72 chars) explaining what and why.
Use "!" after the type/scope for breaking changes and add a "BREAKING CHANGE:" footer.`;

function config(env = process.env) {
  const key = env.OPENAI_API_KEY;
  if (!key) throw new AiError('OPENAI_API_KEY is not set. Copy .env.example to .env or export it in your shell.');
  return {
    key,
    base: (env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, ''),
    model: env.OPENAI_MODEL || 'gpt-4o-mini',
  };
}

async function chat(cfg, messages) {
  let res;
  try {
    res = await fetch(`${cfg.base}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.key}` },
      body: JSON.stringify({ model: cfg.model, messages, temperature: 0.3 }),
      signal: AbortSignal.timeout(60000),
    });
  } catch (e) {
    if (e.name === 'TimeoutError') throw new AiError('The API did not answer within 60s. Try again.');
    throw new AiError(`Could not reach ${cfg.base} (${e.cause?.code || e.message}). Check your network and OPENAI_BASE_URL.`);
  }
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 200);
    if (res.status === 401 || res.status === 403) throw new AiError('The API rejected your key (401/403). Check OPENAI_API_KEY.');
    if (res.status === 404) throw new AiError(`Not found (404): check OPENAI_MODEL "${cfg.model}" and OPENAI_BASE_URL. ${detail}`);
    if (res.status === 429) throw new AiError('Rate limit or quota exceeded (429). Wait a moment or check your plan/billing.');
    if (res.status >= 500) throw new AiError(`The API had a server error (${res.status}). Try again shortly.`);
    throw new AiError(`API error ${res.status}: ${detail}`);
  }
  let data;
  try { data = await res.json(); } catch { throw new AiError('The API returned invalid JSON.'); }
  const text = data?.choices?.[0]?.message?.content;
  if (typeof text !== 'string') throw new AiError('The API response had no message content.');
  return text;
}

/** Asks for a commit message; if the format is invalid, retries once with the problem spelled out. */
async function generateMessage({ cfg, text: diffText, files, skipped, truncated, typeHint, avoid }) {
  let user = `Files changed: ${files.join(', ')}\n`;
  if (skipped.length) user += `Not shown (summarised only): ${skipped.join('; ')}\n`;
  if (truncated) user += 'Note: the diff was truncated for size.\n';
  if (typeHint) user += `The commit type must be "${typeHint}".\n`;
  if (avoid) user += `Do not repeat this earlier suggestion, offer a different wording:\n${avoid}\n`;
  user += `\nStaged diff:\n${diffText || '(no textual changes, only the file list above)'}`;
  const messages = [{ role: 'system', content: SYSTEM }, { role: 'user', content: user }];

  let msg = clean(await chat(cfg, messages));
  let problem = validate(msg);
  if (!problem && typeHint && !msg.startsWith(typeHint)) problem = `type must be "${typeHint}"`;
  if (!problem) return msg;
  messages.push({ role: 'assistant', content: msg }, { role: 'user', content: `That is invalid: ${problem}. Reply again with only the corrected commit message.` });
  msg = clean(await chat(cfg, messages));
  problem = validate(msg);
  if (problem) throw new AiError(`The model did not return a valid Conventional Commit twice (${problem}). Last output:\n${msg}`);
  return msg;
}

module.exports = { generateMessage, config, AiError };
