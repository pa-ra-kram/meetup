import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { baseEnv, bins, data } from './providers.mjs';

function query(id, args, payload = '') {
  return new Promise((resolve, reject) => {
    const child = execFile(
      bins[id],
      args,
      { cwd: join(data, 'work'), env: baseEnv(), timeout: 15000, maxBuffer: 4 * 1024 * 1024 },
      (err, out) => (err ? reject(err) : resolve(out)),
    );
    child.stdin.on('error', () => {});
    child.stdin.end(payload);
  });
}
export function parseModels(id, raw) {
  if (id === 'chatgpt')
    return JSON.parse(raw)
      .models.filter((m) => m.visibility === 'list')
      .map((m) => ({
        id: m.slug,
        label: m.display_name || m.slug,
        ...(/requires usage credits/i.test(m.description) ? {credits:true} : {}),
        efforts: m.supported_reasoning_levels?.map((l) => l.effort) || [],
      }));
  if (id === 'gemini')
    return raw
      .split(/\r?\n/)
      .filter((line) => line.startsWith('gemini-'))
      .map((line) => {
        const [id, label] = line.split('\t');
        return { id, label: label || id, efforts: [] };
      });
  for (const line of raw.split('\n')) {
    if (!line.startsWith('{')) continue;
    const event = JSON.parse(line);
    const list = event.response?.response?.models;
    if (event.type === 'control_response' && Array.isArray(list)) {
      return list
        .filter((m) => m.value !== 'default')
        .map((m) => ({
          id: m.value,
          label: m.description?.split(' · ')[0] || m.displayName,
          credits: /requires usage credits/i.test(m.description),
          info: m.description,
          efforts: m.supportedEffortLevels || [],
        }));
    }
  }
  return [];
}

const sources = {
  chatgpt: () => readFile(join(process.env.MEETUP_MODEL_CACHE || join(homedir(), '.codex'), 'models_cache.json'), 'utf8'),
  gemini: () => query('gemini', ['models']),
  // Initialize the CLI protocol without sending a conversation or an inference request.
  claude: () =>
    query(
      'claude',
      [
        '-p',
        '--restricted',
        '--tools',
        '',
        '--strict-mcp-config',
        '--disable-slash-commands',
        '--no-session-persistence',
        '--input-format',
        'stream-json',
        '--output-format',
        'stream-json',
        '--verbose',
      ],
      JSON.stringify({ type: 'control_request', request_id: 'catalog', request: { subtype: 'initialize' } }) +
        '\n',
    ),
};
// Resolve only the addressed client during a turn. Share in-flight discovery
// with the Models dialog without starting the other clients.
export function catalogCache(load) {
  const cache = new Map();
  return function lookup(id, refresh = false) {
    const prior = cache.get(id);
    if (!refresh && prior?.expires > Date.now()) return prior.value;
    const value = Promise.resolve()
      .then(() => load(id))
      .catch(() => [])
      .then((list) => {
        // A delayed failure must not evict a newer manual refresh.
        if (!list.length && cache.get(id)?.value === value) cache.delete(id);
        return list;
      });
    cache.set(id, { value, expires: Date.now() + 300000 });
    return value;
  };
}

export const providerModels = catalogCache(async (id) => parseModels(id, await sources[id]()));

export async function modelList(refresh) {
  return Object.fromEntries(
    await Promise.all(Object.keys(sources).map(async (id) => [id, await providerModels(id, refresh)])),
  );
}
