// Standalone owner gateway. Install outside the writable project checkout.
// Caddy supplies TLS and restricts source networks. Never pass client
// identity, forwarding, authorization or cookie headers to the backend.
import http from 'node:http';
import fs from 'node:fs';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { proxyAccess } from './access.mjs';

const cookie = '__Host-meetup';
const hash = (value) => createHash('sha256').update(value).digest('hex');
const loginPage = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sign in to Meetup</title><style>
body{margin:0;display:grid;place-items:center;min-height:100svh;background:#f4f5f0;color:#173a35;font:16px system-ui}
form{width:min(21rem,84vw)}h1{font-size:2.5rem;letter-spacing:-.05em;margin:0 0 1.6rem}
input,button{display:block;width:100%;box-sizing:border-box;font:inherit;padding:14px;border-radius:9px}
input{margin:9px 0 18px;border:1px solid #a2b4ab}button{background:#174a40;color:white;border:none;cursor:pointer}
p{color:#984314}</style><form method="post" action="/login"><h1>Meetup</h1>
<input type="hidden" name="username" value="owner" autocomplete="username">
<label>Owner password<input name="password" type="password" autocomplete="current-password" required autofocus></label>
<button>Sign in</button></form></html>`;

export function gateway(config, dir, now = Date.now) {
  const { owner, origin, key, passwordHash, backendPort, lifetime = 604800 } = config;
  proxyAccess(config);
  if (
    !/^[a-f0-9]{64}$/.test(passwordHash) ||
    !Number.isInteger(backendPort) ||
    !Number.isInteger(lifetime) ||
    lifetime < 1 ||
    lifetime > 2592000
  )
    throw Error('Invalid gateway settings');
  const host = new URL(origin).host;
  const file = join(dir, 'sessions.json');
  const sessions = new Map(fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : []);
  const streams = new Map();
  const attempts = [];
  function save() {
    fs.writeFileSync(file + '.new', JSON.stringify([...sessions]), { mode: 0o600 });
    fs.renameSync(file + '.new', file);
  }
  function revoke(id) {
    sessions.delete(id);
    for (const [res, token] of streams) if (token === id) res.end();
  }
  function expire() {
    const count = sessions.size;
    for (const [id, until] of sessions) if (until <= now()) revoke(id);
    if (sessions.size !== count) save();
  }
  const timer = setInterval(expire, 1000).unref();
  const server = http.createServer(async (req, res) => {
    const end = (code, text = '') => {
      res.statusCode = code;
      res.end(text);
    };
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
    );
    try {
      const h = req.headers,
        post = req.method === 'POST';
      if (
        h.host !== host ||
        h['x-forwarded-proto'] !== 'https' ||
        !/^\/(?!\/)/.test(req.url) ||
        (!post && req.method !== 'GET') ||
        ((post || h.origin !== undefined) && h.origin !== origin)
      )
        return end(403);
      const url = new URL(req.url, origin);
      if (url.origin !== origin) return end(403);
      const path = url.pathname;
      const token = hash(
        (h.cookie || '')
          .split(';')
          .map((x) => x.trim())
          .find((x) => x.startsWith(cookie + '=')) || '',
      );
      expire();
      const redirect = (value, age) => {
        res.setHeader(
          'Set-Cookie',
          cookie + '=' + value + '; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=' + age,
        );
        res.setHeader('Location', '/');
        end(303);
      };
      if (post && path === '/login') {
        if (h['content-type'] !== 'application/x-www-form-urlencoded') return end(415);
        while (attempts.length && attempts[0] <= now() - 60000) attempts.shift();
        if (attempts.length >= 10) return end(429, 'Try again in a minute.');
        attempts.push(now());
        let body = '';
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 2048) return end(413);
        }
        const password = new URLSearchParams(body).get('password') || '';
        // Only randomly generated 192-bit or longer owner secrets are supported.
        if (!timingSafeEqual(Buffer.from(hash(password)), Buffer.from(passwordHash))) {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          return end(401, loginPage.replace('<label>', '<p>Incorrect password. Try again.</p><label>'));
        }
        const value = randomBytes(32).toString('base64url');
        revoke(token);
        while (sessions.size >= 24) revoke(sessions.keys().next().value);
        sessions.set(hash(cookie + '=' + value), now() + lifetime * 1000);
        save();
        return redirect(value, lifetime);
      }
      if (!sessions.has(token)) {
        if (!post && path === '/') {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          return end(200, loginPage);
        }
        return end(401, 'Sign in to Meetup.');
      }
      if (post && ['/logout', '/logout-all'].includes(path)) {
        if (path === '/logout-all') for (const id of sessions.keys()) revoke(id);
        else revoke(token);
        save();
        return redirect('', 0);
      }
      if (
        (post && (!path.startsWith('/api/') || h['x-meetup-profile'] !== 'default')) ||
        (!post && !['/', '/app.js', '/app.css', '/icon.svg', '/events', '/oauth'].includes(path))
      )
        return end(403);
      const headers = { host, 'x-meetup-user': owner, 'x-meetup-key': key, 'x-forwarded-proto': 'https' };
      for (const name of ['content-type', 'origin', 'x-meetup', 'x-meetup-profile'])
        if (h[name]) headers[name] = h[name];
      const upstream = http.request(
        { hostname: '127.0.0.1', port: backendPort, method: req.method, path: path + url.search, headers },
        (response) => {
          if (!sessions.has(token)) {
            response.destroy();
            return end(401);
          }
          if (path === '/events') streams.set(res, token);
          res.writeHead(response.statusCode, response.headers);
          response.pipe(res);
          response.on('error', () => res.destroy());
        },
      );
      upstream.on('error', () => {
        if (!res.headersSent) end(503, 'Workspace temporarily unavailable.');
        else res.destroy();
      });
      res.on('close', () => {
        streams.delete(res);
        upstream.destroy();
      });
      req.pipe(upstream);
    } catch {
      if (!res.headersSent) end(400);
      else res.destroy();
    }
  });
  server.once('close', () => clearInterval(timer));
  return server;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  process.umask(0o077);
  const dir = import.meta.dirname;
  const file = join(dir, 'gateway.json');
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.uid !== process.getuid() || stat.mode & 0o077)
    throw Error('Protect gateway settings');
  const config = JSON.parse(fs.readFileSync(file, 'utf8'));
  gateway(config, dir).listen(config.port, '127.0.0.1');
}
