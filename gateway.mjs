// Install the gateway outside the writable project checkout. Caddy limits
// source networks and terminates TLS. Only the gateway handles PINs and cookies.
import http from 'node:http';
import fs from 'node:fs';
import { createHash, randomBytes, timingSafeEqual, scryptSync } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { proxyAccess, validProfile } from './access.mjs';

const cookie = '__Host-meetup';
const hash = (value) => createHash('sha256').update(value).digest('hex');
const validPin = (pin) => typeof pin === 'string' && /^[0-9]{4,64}$/.test(pin);
const derive = (pin, salt) => scryptSync(pin, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 ** 2 });

function openAccounts(dir) {
  const file = join(dir, 'access.sqlite');
  if (!fs.existsSync(file)) fs.closeSync(fs.openSync(file, 'wx', 0o600));
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.uid !== process.getuid() || stat.mode & 0o077 || stat.nlink !== 1)
    throw Error('Protect gateway accounts');
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS pins (id TEXT PRIMARY KEY, salt BLOB, digest BLOB,
      failures INTEGER DEFAULT 0, blocked INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, profile TEXT REFERENCES pins(id), until INTEGER);
    CREATE TRIGGER IF NOT EXISTS pin_changed AFTER UPDATE OF digest ON pins
      BEGIN DELETE FROM sessions WHERE profile = NEW.id; END;
  `);
  return db;
}

function setPin(db, id, pin) {
  if (!validProfile(id) || !validPin(pin)) throw Error('Expected profile ID and 4 to 64 digits.');
  const salt = randomBytes(16);
  db.prepare(
    `INSERT INTO pins(id,salt,digest) VALUES(?,?,?)
    ON CONFLICT(id) DO UPDATE SET salt=excluded.salt, digest=excluded.digest, failures=0, blocked=0`,
  ).run(id, salt, derive(pin, salt));
}

// One-time provisioning or local recovery. Never take PINs from argv.
export function provision(dir, id, pin) {
  const db = openAccounts(dir);
  try {
    setPin(db, id, pin);
  } finally {
    db.close();
  }
}

export function gateway(config, dir, now = Date.now) {
  const { owner, origin, key, backendPort, lifetime = 604800 } = config;
  proxyAccess(config);
  if (!Number.isInteger(backendPort) || !Number.isInteger(lifetime) || lifetime < 1 || lifetime > 2592000)
    throw Error('Invalid gateway settings');
  const host = new URL(origin).host;
  const db = openAccounts(dir);
  const streams = new Map();
  const identity = { host, 'x-meetup-user': owner, 'x-meetup-key': key, 'x-forwarded-proto': 'https' };
  const session = db.prepare('SELECT profile FROM sessions WHERE token=? AND until>?');
  const current = (token) => session.get(token, now())?.profile;
  function expire() {
    db.prepare('DELETE FROM sessions WHERE until<=?').run(now());
    for (const [res, token] of streams) if (!current(token)) res.end();
  }
  const timer = setInterval(expire, 1000).unref();

  // The browser cannot call either directory action directly. Forward only
  // the requested name, never the credentials or raw client headers.
  async function directory(action, body = {}) {
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: backendPort,
          path: '/api/' + action,
          method: 'POST',
          signal: AbortSignal.timeout(5000),
          headers: {
            ...identity,
            origin,
            'x-meetup': '1',
            'content-type': 'application/json',
            'x-meetup-profile': 'default',
            'x-meetup-directory': '1',
          },
        },
        (res) => {
          let data = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => (data += chunk));
          res.on('error', reject);
          res.on('end', () => {
            try {
              if (res.statusCode !== 200) throw Error('Directory unavailable');
              resolve(JSON.parse(data));
            } catch (err) {
              reject(err);
            }
          });
        },
      );
      req.on('error', reject);
      req.end(JSON.stringify(body));
    });
  }

  const server = http.createServer(async (req, res) => {
    const end = (code, text = '') => {
      res.statusCode = code;
      res.end(text);
    };
    const json = (code, data) => {
      res.setHeader('Content-Type', 'application/json');
      end(code, JSON.stringify(data));
    };
    const error = (code, message) => json(code, { error: message });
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
      const setCookie = (value) =>
        res.setHeader(
          'Set-Cookie',
          cookie + '=' + value + '; Secure; HttpOnly; SameSite=Lax; Path=/' + (value ? '' : '; Max-Age=0'),
        );
      const profile = current(token);
      const issue = (id) => {
        const value = randomBytes(32).toString('base64url');
        db.prepare('DELETE FROM sessions WHERE token=?').run(token);
        db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(
          hash(cookie + '=' + value),
          id,
          now() + lifetime * 1000,
        );
        db.exec(
          'DELETE FROM sessions WHERE token IN (SELECT token FROM sessions ORDER BY until DESC, rowid DESC LIMIT -1 OFFSET 64)',
        );
        expire();
        setCookie(value);
        json(200, { id });
      };
      if (!post && path === '/profiles') {
        const profiles = await directory('profiles');
        return json(
          200,
          profiles.map(({ id, name }) => ({ id, name })),
        );
      }
      if (post && ['/login', '/change-pin', '/add-profile'].includes(path)) {
        if (h['content-type'] !== 'application/json') return end(415);
        let body = '';
        req.setEncoding('utf8');
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 2048) return end(413);
        }
        const { id, pin, newPin, name } = JSON.parse(body);
        if (path !== '/login') {
          if (!profile || current(token) !== profile || profile !== id) return end(401);
          if (path === '/add-profile' && profile !== 'default') return end(403);
          if (!validPin(newPin)) return error(400, 'Enter 4 to 64 digits.');
        }
        if (!validProfile(id) || !validPin(pin)) return error(400, 'Enter 4 to 64 digits.');
        const record = db.prepare('SELECT * FROM pins WHERE id=?').get(id);
        if (!record) return error(401, 'Profile unavailable. Ask the owner to set a PIN.');
        const blocked = () =>
          error(
            429,
            'Too many attempts. Try again in ' + Math.ceil((record.blocked - now()) / 60000) + ' min.',
          );
        if (record.blocked > now()) return blocked();
        if (!timingSafeEqual(derive(pin, record.salt), record.digest)) {
          const count = record.failures + 1;
          record.blocked = count < 5 ? 0 : now() + Math.min(60, 2 ** (count - 5)) * 60000;
          db.prepare('UPDATE pins SET failures=?, blocked=? WHERE id=?').run(count, record.blocked, id);
          return record.blocked ? blocked() : error(401, 'Incorrect PIN. Try again.');
        }
        db.prepare('UPDATE pins SET failures=0, blocked=0 WHERE id=?').run(id);
        if (path === '/add-profile') {
          if (typeof name !== 'string' || !name.trim() || name.trim().length > 48)
            return error(400, 'Enter a name up to 48 characters.');
          const created = await directory('create-profile', { name }).catch(() => null);
          if (!created) return error(400, 'Cannot add profile. Check that the name is unique.');
          if (
            !validProfile(created.id) ||
            created.id === 'default' ||
            db.prepare('SELECT 1 FROM pins WHERE id=?').get(created.id)
          )
            return end(409);
          setPin(db, created.id, newPin);
          return json(200, { id: created.id });
        }
        if (path === '/change-pin') setPin(db, id, newPin);
        return issue(id);
      }
      // Device traffic has one endpoint. The backend checks its separate
      // bearer token. Never elevate this request to a browser session.
      const device = post && path === '/companion/v1' && /^[a-f0-9]{64}$/.test(h['x-meetup-device'] || '');
      const asset = !post && ['/', '/app.js', '/app.css', '/icon.svg'].includes(path);
      if (!asset && !device && !profile) return end(401, 'Sign in to Meetup.');
      if (post && ['/logout', '/logout-all'].includes(path)) {
        if (h['x-meetup-profile'] !== profile) return end(401);
        if (path === '/logout-all') db.prepare('DELETE FROM sessions WHERE profile=?').run(profile);
        else db.prepare('DELETE FROM sessions WHERE token=?').run(token);
        expire();
        setCookie('');
        return json(200, {});
      }
      if (
        !asset && !device &&
        (post
          ? !path.startsWith('/api/') || ['/api/create-profile', '/api/profiles'].includes(path)
          : !['/events', '/oauth'].includes(path))
      )
        return end(403);
      if (
        (!device && post && h['x-meetup-profile'] !== profile) ||
        (path === '/events' && url.searchParams.get('profile') !== profile)
      )
        return end(401);
      const headers = { ...identity, 'x-meetup-profile': profile || 'default' };
      if (device) {
        headers['x-meetup-profile'] = 'default';
        headers['x-meetup-device'] = h['x-meetup-device'];
      }
      for (const name of ['content-type', 'origin', 'x-meetup']) if (h[name]) headers[name] = h[name];
      const upstream = http.request(
        { hostname: '127.0.0.1', port: backendPort, method: req.method, path: path + url.search, headers },
        (response) => {
          if (!asset && !device && current(token) !== profile) {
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
      if (!res.headersSent) error(400, 'Request failed. Please try again.');
      else res.destroy();
    }
  });
  server.once('close', () => {
    clearInterval(timer);
    db.close();
  });
  return server;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  process.umask(0o077);
  const dir = import.meta.dirname;
  if (process.argv[2] === '--set-pin') {
    provision(dir, process.argv[3], fs.readFileSync(0, 'utf8').trim());
  } else {
    const file = join(dir, 'gateway.json');
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.uid !== process.getuid() || stat.mode & 0o077)
      throw Error('Protect gateway settings');
    const config = JSON.parse(fs.readFileSync(file, 'utf8'));
    gateway(config, dir).listen(config.port, '127.0.0.1');
  }
}
