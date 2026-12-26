import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID as uid } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { data, run, status, selectedModel } from './providers.mjs';
import { modelList } from './models.mjs';
import { defaults, recipients, requestFrom, promptFor } from './core.mjs';
import { catalog, mcp, folder, fileAction } from './tools.mjs';

const now = () => Date.now();
function must(v, msg = 'Invalid request.') {
  if (!v) throw Error(msg);
  return v;
}
function checkChoices(choices) {
  for (const key of ['models', 'effort']) {
    const values = choices[key];
    if (values === undefined) continue;
    must(
      values &&
        typeof values === 'object' &&
        !Array.isArray(values) &&
        Object.values(values).every(
          (v) => typeof v === 'string' && (!v || /^[a-z0-9][a-z0-9._:/\[\]-]{0,127}$/i.test(v)),
        ),
      'Enter a valid model ID and effort.',
    );
  }
}
function room(project = '') {
  return { id: uid(), title: 'New chat', project, rules: '', messages: [], updated: now() };
}
function filesFrom(input) {
  must(Array.isArray(input) && input.length <= 6, 'Attach up to six files.');
  return input.map(({ name, mime, image, text }) => {
    must(typeof name === 'string' && name.length < 260);
    if (image) {
      must(
        ['image/jpeg', 'image/png', 'image/webp'].includes(mime) && image.length <= 5600000,
        'Use PNG, JPEG or WebP up to 4 MB.',
      );
      return { name, mime, image };
    }
    if (mime === 'application/pdf') {
      try {
        text = execFileSync('pdftotext', ['-', '-'], {
          input: Buffer.from(text, 'base64'),
          timeout: 8000,
          maxBuffer: 360000,
          stdio: ['pipe', 'pipe', 'ignore'],
        })
          .toString()
          .trim();
      } catch {
        throw Error('Unable to extract PDF text. Try a smaller document with selectable text.');
      }
      must(text, 'PDF has no selectable text.');
    }
    must(
      typeof text === 'string' && text.length <= 200000 && !text.includes('\0'),
      'Use a text file under 200,000 characters.',
    );
    return { name, text };
  });
}
export function start(port = 4317, infer = run) {
  process.umask(0o077);
  fs.mkdirSync(join(data, 'work'), { recursive: true });
  const db = new DatabaseSync(join(data, 'meetup.sqlite'));
  db.exec(
    'PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS records (id TEXT PRIMARY KEY, value TEXT NOT NULL);',
  );
  const write = db.prepare('INSERT OR REPLACE INTO records VALUES (?,?)');
  const save = (id, obj) => write.run(id, JSON.stringify(obj));
  const get = (id, def) =>
    JSON.parse(db.prepare('SELECT value FROM records WHERE id=?').get(id)?.value || 'null') ?? def;
  const settings = get('settings', structuredClone(defaults));
  const projects = get('projects', []);
  const connections = get('connections', []);
  const rooms = db
    .prepare("SELECT value FROM records WHERE id LIKE 'room/%'")
    .all()
    .map((r) => JSON.parse(r.value));
  if (!rooms.length) rooms.push(room());
  const jobs = new Map(),
    watchers = new Set();
  const notify = () => watchers.forEach((r) => r.write('data: update\n\n'));
  const persist = (r) => {
    save('room/' + r.id, r);
    notify();
  };
  const saveConnections = () => {
    save('connections', connections);
    notify();
  };
  for (const r of rooms) {
    for (const msg of r.messages)
      if (['pending', 'running'].includes(msg.status)) {
        msg.status = 'stopped';
        msg.error = 'Interrupted by restart.';
      }
    persist(r);
  }
  const origin = 'http://127.0.0.1:' + port;
  const projectOf = (r) => projects.find((p) => p.id === r.project);
  const closed = new Set();
  const context = (id, r, past, current) =>
    promptFor(id, past, current, settings, projectOf(r), r, catalog(projectOf(r), connections));
  const publicState = () => ({
    settings,
    projects,
    connections: connections.map(({ id, name, tools }) => ({ id, name, count: tools.length })),
    rooms: rooms
      .map(({ messages, ...r }) => ({
        ...r,
        count: messages.length,
        busy: jobs.has(r.id),
        preview: messages.at(-1)?.text.slice(0, 45),
      }))
      .sort((a, b) => b.updated - a.updated),
  });
  const activeControllers = new Map();
  async function reply(r, user, order, mode, past, choices) {
    const replies = order.map((by) => ({
      by,
      id: uid(),
      text: '',
      status: 'pending',
      at: now(),
      parent: user.id,
    }));
    const signalGroup = new Map(replies.map((x) => [x.id, new AbortController()]));
    activeControllers.set(r.id, signalGroup);
    r.messages.push(...replies);
    persist(r);
    async function speak(m, prior) {
      const ctl = signalGroup.get(m.id);
      try {
        if (ctl.signal.aborted) throw Error('Stopped');
        m.status = 'running';
        persist(r);
        const prompt = context(m.by, r, prior, user);
        const images = [...prior.filter((x) => x.id !== user.id), user]
          .flatMap((x) => x.files || [])
          .filter((f) => f.image);
        must(
          images.reduce((a, b) => a + b.image.length, 0) < 18000000,
          'Too many images in this chat. Start a new chat to continue.',
        );
        m.model = selectedModel(m.by, choices) || 'CLI default';
        m.effort = choices.effort[m.by];
        let tick = 0;
        const result = await infer(m.by, prompt, choices, images, ctl.signal, (s) => {
          m.text = s;
          if (now() - tick > 120) {
            tick = now();
            notify();
          }
        });
        if (ctl.signal.aborted) throw Error('Stopped');
        Object.assign(m, result, { status: 'done' });
        const req = requestFrom(m.text);
        if (req && catalog(projectOf(r), connections).some((t) => t.name === req.tool)) {
          m.request = req;
          m.scope = JSON.stringify([r.project, projectOf(r).root, projectOf(r).connections]);
        }
      } catch (e) {
        m.status = ctl.signal.aborted ? 'stopped' : 'failed';
        m.error = e.message;
      } finally {
        signalGroup.delete(m.id);
        persist(r);
      }
    }
    if (mode === 'sequential') {
      const buffer = [...past];
      for (const m of replies) {
        await speak(m, buffer.length > past.length ? [...past, user, ...buffer.slice(past.length)] : past);
        buffer.push(m);
      }
    } else await Promise.all(replies.map((m) => speak(m, past)));
    activeControllers.delete(r.id);
  }
  function send(r, b) {
    must(!jobs.has(r.id), 'This chat is still responding.');
    checkChoices(b.once || {});
    const choices = {
      models: { ...settings.models, ...b.once?.models },
      effort: { ...settings.effort, ...b.once?.effort },
    };
    const text = String(b.text || '').trim(),
      files = filesFrom(b.files || []);
    must(text || files.length, 'Enter a message.');
    must(text.length <= 200000, 'Message exceeds 200,000 characters.');
    const last = r.messages.findLast((x) => x.by === 'user');
    const quote = r.messages.find((x) => x.id === b.quote);
    const user = {
      id: uid(),
      by: 'user',
      at: now(),
      text,
      files,
      quote: quote ? { by: quote.by, text: quote.text.slice(0, 1600) } : undefined,
    };
    if (b.edit) {
      must(
        last?.id === b.edit && !r.messages.slice(r.messages.indexOf(last)).some((m) => m.by === 'tool'),
        'Only the most recent unexecuted turn can be edited.',
      );
      save('version/' + uid(), r.messages.slice(r.messages.indexOf(last)));
      r.messages.splice(r.messages.indexOf(last));
    }
    const past = b.blind ? [] : r.messages.slice();
    const order = b.note ? [] : recipients(text);
    user.note = !!b.note;
    user.targets = order;
    user.mode = b.mode;
    user.blind = !!b.blind;
    if (!r.messages.length && r.title === 'New chat')
      r.title =
        text
          .replace(/@(chatgpt|codex|claude|gemini|all)\b/gi, '')
          .trim()
          .replace(/\s+/g, ' ')
          .slice(0, 60) ||
        files[0]?.name ||
        'Discussion';
    r.updated = now();
    r.messages.push(user);
    persist(r);
    if (order.length) {
      jobs.set(r.id, true);
      reply(r, user, order, b.mode, past, choices).finally(() => {
        jobs.delete(r.id);
        persist(r);
      });
    }
    return { targets: order };
  }
  async function api(action, b) {
    const r = rooms.find((x) => x.id === b.room);
    if (action === 'state') return publicState();
    if (action === 'status') return status();
    if (action === 'models') return modelList(b.refresh);
    if (action === 'new') {
      const n = room(b.project || '');
      rooms.push(n);
      persist(n);
      return { id: n.id };
    }
    if (action === 'settings') {
      checkChoices(b.settings);
      for (const k of Object.keys(defaults))
        if (k in b.settings) {
          const v = b.settings[k];
          must(
            typeof defaults[k] === 'string'
              ? typeof v === 'string'
              : v &&
                  typeof v === 'object' &&
                  !Array.isArray(v) &&
                  Object.values(v).every((x) => typeof x === 'string'),
            'Invalid settings.',
          );
        }
      for (const k of Object.keys(defaults)) if (k in b.settings) settings[k] = b.settings[k];
      save('settings', settings);
      notify();
      return {};
    }
    if (action === 'project') {
      const p = b.project;
      must(
        !p.id || !rooms.some((x) => x.project === p.id && jobs.has(x.id)),
        'Wait for the project replies to finish.',
      );
      must(p.title?.trim(), 'Give your project a name.');
      p.root = folder(p.root?.trim());
      p.write = !!p.write;
      p.connections = p.connections || [];
      if (p.id) Object.assign(must(projects.find((x) => x.id === p.id)), p);
      else {
        p.id = uid();
        projects.push(p);
      }
      save('projects', projects);
      notify();
      return p;
    }
    if (action === 'connect') {
      const { name, command, args, token, url } = b.config;
      const c = { name, command, args, token, url, id: uid(), tools: [] };
      must(
        /^[a-z][\w-]{0,32}$/i.test(c.name) &&
          c.name !== 'files' &&
          !connections.some((x) => x.name === c.name),
        'Use a unique name without spaces.',
      );
      const result = await mcp(c, origin, () => {});
      connections.push(c);
      saveConnections();
      return result;
    }
    if (action === 'disconnect') {
      const i = connections.findIndex((c) => c.id === b.id);
      must(i >= 0);
      connections.splice(i, 1);
      saveConnections();
      return {};
    }
    if (action === 'search') {
      const q = String(b.q).toLowerCase();
      return rooms
        .filter(
          (x) =>
            x.title.toLowerCase().includes(q) || x.messages.some((m) => m.text.toLowerCase().includes(q)),
        )
        .map((x) => x.id);
    }
    must(r, 'Chat not found.');
    if (action === 'chat') return { ...r, busy: jobs.has(r.id) };
    if (action === 'room') {
      must(!jobs.has(r.id), 'Wait until all participants finish.');
      Object.assign(r, {
        title: b.title.trim() || 'New chat',
        rules: b.rules,
        project: b.project,
        archived: !!b.archived,
      });
      persist(r);
      return {};
    }
    if (action === 'send') return send(r, b);
    if (action === 'stop') {
      for (const [id, ctl] of activeControllers.get(r.id) || []) if (!b.id || id === b.id) ctl.abort();
      return {};
    }
    if (action === 'context') {
      const targets = b.note ? [] : recipients(b.text);
      const current = { text: b.text, files: filesFrom(b.files || []), quote: undefined };
      const q = r.messages.find((x) => x.id === b.quote);
      if (q) current.quote = { by: q.by, text: q.text.slice(0, 1600) };
      const past = b.blind
        ? []
        : b.edit
          ? r.messages.slice(
              0,
              r.messages.findIndex((x) => x.id === b.edit),
            )
          : r.messages;
      return { targets, prompt: context(targets[0] || 'chatgpt', r, past, current) };
    }
    if (action === 'tool') {
      const m = must(r.messages.find((x) => x.id === b.id)),
        req = m.request,
        p = projectOf(r);
      must(
        req && !m.executed && !closed.has(m.id) && !jobs.has(r.id),
        'This request is no longer available.',
      );
      must(
        m.scope === JSON.stringify([r.project, p?.root, p?.connections]),
        'Project access changed. Request the action again.',
      );
      must(
        catalog(p, connections).some((x) => x.name === req.tool),
        'Tool is disabled for this project.',
      );
      if (req.tool === 'files.write' && !b.revision) return fileAction(p, req);
      must(b.approved === true, 'Review the request first.');
      closed.add(m.id);
      jobs.set(r.id, true);
      notify();
      try {
        let result;
        if (req.tool.startsWith('files.')) result = fileAction(p, req, b.revision);
        else {
          const c = must(connections.find((c) => c.name === req.tool.split('.')[0]));
          result = await mcp(c, origin, saveConnections, { request: req });
          must(typeof result === 'string', 'Reconnect the MCP server.');
        }
        m.executed = true;
        r.messages.push({ by: 'tool', id: uid(), at: now(), text: req.tool + '\n' + result });
        persist(r);
        return {};
      } finally {
        closed.delete(m.id);
        jobs.delete(r.id);
        notify();
      }
    }
    throw Error('Unknown action.');
  }
  const server = http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    try {
      must(req.headers.host === '127.0.0.1:' + port, 'Invalid host.');
      const u = new URL(req.url, origin);
      if (req.method === 'GET' && u.pathname === '/oauth') {
        const c = must(
          connections.find((c) => c.nonce && c.nonce === u.searchParams.get('state') && c.expires > now()),
          'Sign-in expired.',
        );
        const code = must(u.searchParams.get('code'), 'Sign-in cancelled.');
        delete c.nonce;
        saveConnections();
        await mcp(c, origin, saveConnections, { code });
        res.end('Connected. You can close this tab and return to Meetup.');
        return;
      }
      must(!req.headers.origin || req.headers.origin === origin, 'Blocked cross-origin request.');
      if (req.method === 'GET' && u.pathname === '/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write(': connected\n\n');
        watchers.add(res);
        res.on('close', () => watchers.delete(res));
        return;
      }
      if (req.method === 'POST' && u.pathname.startsWith('/api/')) {
        must(
          req.headers['x-meetup'] === '1' && req.headers['content-type'] === 'application/json',
          'Blocked request.',
        );
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          must(size <= 24000000, 'Upload exceeds size limit.');
          chunks.push(chunk);
        }
        const result = await api(u.pathname.slice(5), JSON.parse(Buffer.concat(chunks)));
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(result));
        return;
      }
      const types = {
        '/': 'text/html',
        '/app.js': 'text/javascript',
        '/app.css': 'text/css',
        '/icon.svg': 'image/svg+xml',
      };
      must(req.method === 'GET' && Object.hasOwn(types, u.pathname), 'Not found.');
      res.setHeader('Content-Type', types[u.pathname] + '; charset=utf-8');
      res.end(
        fs.readFileSync(
          join(import.meta.dirname, 'dist', u.pathname === '/' ? 'index.html' : u.pathname.slice(1)),
        ),
      );
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
  });
  server.on('close', () => db.close());
  server.listen(port, '127.0.0.1');
  server.stop = () => {
    for (const group of activeControllers.values()) for (const ctl of group.values()) ctl.abort();
    for (const w of watchers) w.end();
    server.close();
  };
  return server;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const s = start(Number(process.env.MEETUP_PORT || 4317));
  process.on('SIGTERM', () => s.stop());
  process.on('SIGINT', () => s.stop());
}
