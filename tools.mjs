import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createTwoFilesPatch } from 'diff';
import { baseEnv, data } from './providers.mjs';

export function folder(value) {
  if (!value) return '';
  if (!path.isAbsolute(value)) throw Error('Use an absolute Mac project folder path.');
  const root = fs.realpathSync(value);
  if (
    !fs.statSync(root).isDirectory() ||
    ['/', homedir(), '/Users', '/etc', '/private', '/usr', '/System', '/Library'].includes(root) ||
    root === data ||
    root.startsWith(data + '/')
  )
    throw Error('Select a specific project folder.');
  return root;
}
export function allowed(s) {
  return (
    s &&
    !s.startsWith('.') &&
    !/^(node_modules|credentials|id_rsa|secrets?)(\.|$)|\.(key|p12|pem|pfx|sqlite|db)$|[/\\\0]/i.test(s)
  );
}
export function fileAction(project, req, commit) {
  const root = folder(project?.root);
  if (!root || root !== project.root) throw Error('Choose the original project folder first.');
  const rel = req.args.path ?? '';
  const parts = rel === '' ? [] : rel.split('/');
  if (!parts.every(allowed) || (!parts.length && req.tool !== 'files.list'))
    throw Error('Use a relative path without hidden or sensitive files.');
  let dest = root;
  for (const [i, part] of parts.entries()) {
    dest = path.join(dest, part);
    const st = fs.lstatSync(dest, { throwIfNoEntry: false });
    if (st?.isSymbolicLink() || (!st && i !== parts.length - 1))
      throw Error('Choose an existing parent directory with no links.');
  }
  if (req.tool === 'files.list')
    return fs
      .readdirSync(dest, { withFileTypes: true })
      .filter((d) => allowed(d.name) && !d.isSymbolicLink())
      .slice(0, 500)
      .map((d) => d.name + (d.isDirectory() ? '/' : ''))
      .join('\n');
  const st = fs.statSync(dest, { throwIfNoEntry: false });
  if (st && (!st.isFile() || st.nlink !== 1 || st.size > 120000))
    throw Error('Only single-link text files up to 120 KB are supported.');
  const old = st
    ? new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(fs.readFileSync(dest))
    : '';
  if (old.includes('\0')) throw Error('Binary file.');
  if (req.tool === 'files.read') {
    if (!st) throw Error('File does not exist.');
    return old;
  }
  const content = req.args.content;
  if (
    req.tool !== 'files.write' ||
    !project.write ||
    typeof content !== 'string' ||
    content.includes('\0') ||
    Buffer.byteLength(content) > 120000
  )
    throw Error('Writing is disabled or file content is invalid.');
  const revision = createHash('sha256')
    .update(JSON.stringify([root, rel, !!st, old, content]))
    .digest('hex');
  if (!commit) return { diff: createTwoFilesPatch(rel, rel, old, content), revision };
  if (commit !== revision) throw Error('The file changed. Review the diff again.');
  const tmp = path.join(path.dirname(dest), '.meetup-' + randomUUID());
  try {
    fs.writeFileSync(tmp, content, { flag: 'wx', mode: 0o600 });
    if (st) fs.chmodSync(tmp, st.mode & 0o777);
    fs.renameSync(tmp, dest);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  return 'Wrote ' + rel;
}

export function catalog(project, connections, mode = 'discuss', participant) {
  const out = [];
  if (project?.root) {
    out.push(
      { name: 'files.list', args: { path: 'relative directory, empty string for root' } },
      { name: 'files.read', args: { path: 'relative file' } },
    );
    if (project.write && !project.autoCheck && mode === 'discuss')
      out.push({
        name: 'files.write',
        args: { path: 'relative file, parent must exist', content: 'entire new text' },
      });
  }
  for (const c of connections.filter((c) => project?.connections?.includes(c.id))) {
    if (
      project.write &&
      mode !== 'plan' &&
      (!project.mcpParticipants || project.mcpParticipants.includes(participant))
    )
      for (const t of c.tools)
        out.push({
          name: c.name + '.' + t.name,
          description: t.description?.slice(0, 320),
          inputSchema: t.inputSchema,
        });
  }
  return out;
}

export async function mcp(c, origin, save, params = {}) {
  let url;
  const client = new Client({ name: 'Meetup', version: '0.1.0' });
  let transport;
  if (c.command) {
    if (!path.isAbsolute(c.command) || !Array.isArray(c.args) || !c.args.every((a) => typeof a === 'string'))
      throw Error('Use an absolute executable and a JSON argument list.');
    transport = new StdioClientTransport({
      command: c.command,
      args: c.args,
      env: baseEnv(),
      cwd: path.join(data, 'work'),
      stderr: 'ignore',
    });
  } else {
    const address = new URL(c.url);
    if (
      address.protocol !== 'https:' &&
      !(address.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(address.hostname))
    )
      throw Error('Use HTTPS or a local HTTP endpoint.');
    const redirect = origin + '/oauth';
    const authProvider = {
      redirectUrl: redirect,
      clientMetadata: {
        client_name: 'Meetup local',
        redirect_uris: [redirect],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      },
      state() {
        c.nonce = randomUUID();
        c.expires = Date.now() + 600000;
        save();
        return c.nonce;
      },
      clientInformation: () => c.registration,
      saveClientInformation(v) {
        c.registration = v;
        save();
      },
      tokens: () => c.tokens,
      saveTokens(v) {
        c.tokens = v;
        save();
      },
      redirectToAuthorization(v) {
        if (v.protocol !== 'https:') throw Error('Invalid sign-in URL.');
        url = v.toString();
      },
      saveCodeVerifier(v) {
        c.verifier = v;
        save();
      },
      codeVerifier: () => c.verifier,
      invalidateCredentials(scope) {
        if (scope === 'all' || scope === 'tokens') delete c.tokens;
        if (scope === 'all' || scope === 'client') delete c.registration;
        save();
      },
    };
    transport = new StreamableHTTPClientTransport(
      address,
      c.token ? { requestInit: { headers: { Authorization: 'Bearer ' + c.token } } } : { authProvider },
    );
  }
  try {
    if (params.code) await transport.finishAuth(params.code);
    await client.connect(transport, { timeout: 20000 });
    if (params.request) {
      const result = await client.callTool({
        name: params.request.tool.slice(c.name.length + 1),
        arguments: params.request.args,
      });
      return JSON.stringify({
        error: result.isError || false,
        content: result.content.filter((e) => e.type === 'text'),
      }).slice(0, 80000);
    }
    const tools = [];
    let cursor;
    do {
      const r = await client.listTools({ cursor });
      tools.push(...r.tools);
      cursor = r.nextCursor;
    } while (cursor && tools.length < 300);
    c.tools = tools;
    save();
    return { count: tools.length };
  } catch (e) {
    if (url) return { url };
    throw Error(
      'MCP connection or call failed. Check the endpoint, sign-in and server permissions. ' + (e.code || ''),
    );
  } finally {
    await client.close().catch(() => {});
  }
}
