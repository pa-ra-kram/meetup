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
  chatgpt: () => readFile(join(homedir(), '.codex/models_cache.json'), 'utf8'),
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
let cached;
export async function modelList(refresh) {
  if (!refresh && cached?.expires > Date.now()) return cached.value;
  const value = Object.fromEntries(
    await Promise.all(
      Object.entries(sources).map(async ([id, source]) => {
        try {
          return [id, parseModels(id, await source())];
        } catch {
          return [id, []];
        }
      }),
    ),
  );
  cached = { value, expires: Date.now() + 300000 };
  return value;
}
