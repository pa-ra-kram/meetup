import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, isAbsolute } from 'node:path';
import { promisify } from 'node:util';
import { bins, baseEnv, data } from './providers.mjs';

// Only user-level sources. Never load project files or accept paths from the browser.
export async function readSource(source) {
  if (source === 'Codex') {
    const { stdout } = await promisify(execFile)(bins.chatgpt, ['mcp', 'list', '--json'], {
      cwd: join(data, 'work'), timeout: 10000, maxBuffer: 4000000,
      env: { ...baseEnv(), CODEX_HOME: process.env.CODEX_HOME || join(homedir(), '.codex') },
    });
    return JSON.parse(stdout);
  }
  const file = source === 'Claude Code' ? join(homedir(), '.claude.json')
    : source === 'Claude Desktop' ? join(homedir(), 'Library/Application Support/Claude/claude_desktop_config.json')
    : null;
  if (!file) throw Error('Unknown source.');
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  if (!stat) return {};
  if (!stat.isFile() || stat.size > 16000000) throw Error('Invalid configuration.');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function requireSetting(ok) {
  if (!ok) throw Error('Unsupported settings or missing environment variables.');
}
function literal(value) {
  requireSetting(typeof value === 'string' && !/\0|\$\{|^\*{3,}$|^<?\[?redacted\]?>?$/i.test(value));
  return value;
}
function entries(obj) {
  requireSetting(!obj || (typeof obj === 'object' && !Array.isArray(obj)));
  return Object.entries(obj ?? {});
}
function executable(command) {
  literal(command);
  if (isAbsolute(command)) return command;
  requireSetting(/^[\w.-]+$/.test(command));
  for (const dir of (process.env.PATH || '').split(':').filter(isAbsolute)) {
    try {
      const file = join(dir, command);
      fs.accessSync(file, fs.constants.X_OK);
      if (fs.statSync(file).isFile()) return file;
    } catch { /* Try the next PATH entry. */ }
  }
  throw Error('Executable missing from PATH.');
}
function normalize(raw, env) {
  const t = raw.transport ?? raw;
  const variable = key => {
    requireSetting(typeof key === 'string' && Object.hasOwn(env, key) && env[key]);
    return literal(env[key]);
  };
  requireSetting(!raw.disabled_reason && !t.disabled && t.enabled !== false);
  const filters = { enabledTools: raw.enabled_tools, disabledTools: raw.disabled_tools };
  for (const list of Object.values(filters))
    requireSetting(list == null || (Array.isArray(list) && list.every(x => typeof x === 'string')));
  if (t.command && !t.url && (!t.type || t.type === 'stdio')) {
    const command = executable(t.command);
    requireSetting(!t.cwd || isAbsolute(t.cwd));
    requireSetting(Array.isArray(t.args ?? []) && Array.isArray(t.env_vars ?? []));
    const vars = [...(Array.isArray(t.env)
      ? t.env.map(key => [key, variable(key)])
      : entries(t.env).map(([key, value]) => [key, literal(value)])),
      ...(t.env_vars ?? []).map(key => [key, variable(key)])];
    requireSetting(vars.every(([key]) => /^[a-z_]\w*$/i.test(key)));
    return { command, args: (t.args ?? []).map(literal), env: Object.fromEntries(vars), cwd: t.cwd || undefined, ...filters };
  }
  requireSetting(!t.command && ['http', 'streamable_http', 'streamableHttp'].includes(t.type ?? 'http'));
  const address = new URL(literal(t.url));
  requireSetting(!address.username && !address.password &&
    (address.protocol === 'https:' || (address.protocol === 'http:' && ['localhost','127.0.0.1'].includes(address.hostname))));
  const headers = new Headers();
  for (const [key, value] of [...entries(t.headers), ...entries(t.http_headers),
    ...entries(t.env_http_headers).map(([key, value]) => [key, variable(value)])]) {
    requireSetting(!/^(host|connection|content-length|transfer-encoding|upgrade)$/i.test(key));
    headers.set(key, literal(value));
  }
  if (t.bearer_token_env_var) headers.set('Authorization', 'Bearer ' + variable(t.bearer_token_env_var));
  return { url: address.href, headers: Object.fromEntries(headers), ...filters };
}

function candidates(source, doc, env) {
  const rows = source === 'Codex' ? doc.map(x => [x.name, x]) : entries(doc.mcpServers);
  return rows.flatMap(([name, raw]) => {
    if (!raw || raw.disabled_reason || typeof name !== 'string' || raw.enabled === false || raw.disabled ||
        doc.disabledMcpServers?.includes(name)) return [];
    try {
      const config = normalize(raw, env);
      const revision = createHash('sha256').update(JSON.stringify([source, name, config])).digest('hex');
      const target = config.command
        ? basename(config.command) + ' - ' + config.args.length + ' arguments, ' + Object.keys(config.env).length + ' variables'
        : new URL(config.url).origin + ' - ' + Object.keys(config.headers).length + ' headers';
      return [{ preview: { source, name, revision, target, local: !!config.command }, config }];
    } catch {
      return [{ preview: { source, name, error: 'Check transport, executable, environment or masked values.' } }];
    }
  });
}

export async function scanServers(read = readSource, env = process.env) {
  const groups = await Promise.all(['Codex', 'Claude Code', 'Claude Desktop'].map(async source => {
    try {
      return { source, servers: candidates(source, await read(source), env).map(x => x.preview) };
    } catch {
      return { source, servers: [], error: 'Could not read this source. Check installation and configuration.' };
    }
  }));
  return { groups };
}

// Re-resolve the exact reviewed settings before discovery, OAuth completion and every call.
export async function linkedSettings(link, read = readSource, env = process.env) {
  try {
    const rows = candidates(link.source, await read(link.source), env);
    const match = rows.find(x => x.preview.name === link.name && x.preview.revision === link.revision);
    if (match?.config) return match.config;
  } catch { /* Never forward provider output or configuration errors. */ }
  throw Error('MCP settings changed, disabled or unavailable. Scan and reconnect.');
}

export function filterTools(tools, settings) {
  return tools.filter(t => (!settings.enabledTools || settings.enabledTools.includes(t.name)) &&
    !settings.disabledTools?.includes(t.name));
}
