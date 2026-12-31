import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gateway, provision } from '../gateway.mjs';
import { limited } from '../capacity.mjs';
import { loadAccess } from '../access.mjs';

test('server requires its private configuration', () => {
  const old = process.env.MEETUP_SERVER;
  try {
    process.env.MEETUP_SERVER = '1';
    assert.throws(() => loadAccess(join(tmpdir(), 'absent-meetup-config')), /missing/);
  } finally {
    if (old) process.env.MEETUP_SERVER = old;
    else delete process.env.MEETUP_SERVER;
  }
});
test('provider queue honors capacity, cancellation and failed jobs', async () => {
  const order = [];
  let release;
  const run = limited(async (id) => {
    order.push(id);
    if (id === 1) await new Promise((r) => (release = r));
    if (id === 3) throw Error('failed');
  }, 1);
  const start = (id, ctl = new AbortController()) => run(id, null, null, null, ctl.signal);
  const ctl = new AbortController();
  const one = start(1),
    two = start(2, ctl),
    three = start(3),
    four = start(4);
  ctl.abort();
  await assert.rejects(two, /Stopped/);
  assert.deepEqual(order, [1]);
  release();
  await one;
  await assert.rejects(three, /failed/);
  await four;
  assert.deepEqual(order, [1, 3, 4]);
});
test(
  'profile sessions enforce PINs on the wire, across tabs and restarts',
  {
    skip: !!process.env.MEETUP_TEST_PORT,
    timeout: 30000,
  },
  async (t) => {
    const dir = fs.mkdtempSync(join(tmpdir(), 'meetup-gate-'));
    const host = 'chat.example.test',
      origin = 'https://' + host;
    const config = { origin, owner: 'test', key: 'a'.repeat(64) };
    const previous = process.env.MEETUP_HOME;
    process.env.MEETUP_HOME = dir;
    fs.writeFileSync(join(dir, '.lan.json'), JSON.stringify(config), { mode: 0o600 });
    const { start } = await import('../server.mjs');
    const server = start(0);
    let now = 1234,
      proxy;
    t.after(() => {
      proxy?.closeAllConnections();
      proxy?.close();
      server.stop();
      if (previous) process.env.MEETUP_HOME = previous;
      else delete process.env.MEETUP_HOME;
      fs.rmSync(dir, { recursive: true, force: true });
    });
    await once(server, 'listening');
    const gatewayStart = async () => {
      proxy = gateway(
        { ...config, backendPort: server.address().port, lifetime: 300 },
        dir,
        () => now,
      ).listen(0, '127.0.0.1');
      await once(proxy, 'listening');
    };
    assert.throws(() => provision(dir, 'default', '123'), /digits/);
    provision(dir, 'default', '0456');
    await gatewayStart();
    let cookie = '',
      id = 'default';
    const request = (path, body, extra = {}) =>
      new Promise((resolve, reject) => {
        const req = http.request(
          {
            hostname: '127.0.0.1',
            port: proxy.address().port,
            path,
            method: body === undefined ? 'GET' : 'POST',
            headers: {
              host,
              origin,
              cookie,
              'x-forwarded-proto': 'https',
              'content-type': 'application/json',
              'x-meetup': '1',
              'x-meetup-profile': id,
              ...extra,
            },
          },
          (res) => {
            if (path.startsWith('/events') && res.statusCode === 200) return resolve(res);
            let raw = '';
            res.on('data', (chunk) => (raw += chunk));
            res.on('end', () =>
              resolve({
                status: res.statusCode,
                cookie: res.headers['set-cookie']?.[0],
                data:
                  raw && res.headers['content-type']?.includes('application/json') ? JSON.parse(raw) : raw,
              }),
            );
          },
        );
        req.on('error', reject);
        req.end(body === undefined ? undefined : JSON.stringify(body));
      });
    const auth = async (pin, newPin) => {
      const r = await request(newPin ? '/change-pin' : '/login', { id, pin, newPin });
      assert.equal(r.status, 200);
      assert.match(r.cookie, /Secure; HttpOnly; SameSite=Lax/);
      cookie = r.cookie.split(';')[0];
      return cookie;
    };
    const owner = { id, pin: '0456' };
    assert.equal((await request('/api/state', {})).status, 401);
    assert.equal((await request('/events?profile=default')).status, 401);
    assert.equal((await request('/login', owner, { origin: 'https://other.test' })).status, 403);
    assert.equal((await request('/login', { password: 'example' })).status, 400);
    assert.equal((await request('/change-pin', { ...owner, newPin: '1111' })).status, 401);
    const loginPath = '/api/provider-login';
    const attempt = { op: 'poll', id: 'missing' };
    assert.equal((await request(loginPath, attempt)).status, 401);
    const first = await auth(owner.pin);
    assert.match((await request(loginPath, attempt)).data.error, /expired/);
    assert.equal((await request(loginPath, attempt, { origin: 'https://other.test' })).status, 403);
    assert.equal((await request(loginPath + '?query=disabled', attempt)).status, 400);
    assert.equal((await request(loginPath, { ...attempt, code: 'x'.repeat(4096) })).status, 400);
    proxy.closeAllConnections();
    proxy.close();
    await once(proxy, 'close');
    await gatewayStart();
    assert.equal((await request('/api/state', {})).status, 200);
    assert.equal(
      (await request('/api/create-profile', { name: 'Bypass' }, { 'x-meetup-directory': '1' })).status,
      403,
    );
    assert.equal((await request('/add-profile', { ...owner, name: 'Guest', newPin: '123a' })).status, 400);
    const added = await request('/add-profile', { ...owner, name: 'Guest', newPin: '9876' });
    assert.equal(added.status, 200);
    const guest = added.data.id;
    const profiles = (await request('/profiles')).data;
    assert.equal(profiles.length, 2);
    assert.deepEqual(profiles[1], { id: guest, name: 'Guest' });
    assert.equal((await request('/api/state', {}, { 'x-meetup-profile': guest })).status, 401);
    assert.equal((await request('/events?profile=' + guest)).status, 401);
    const stream = await request('/events?profile=default');
    stream.resume();
    const end = once(stream, 'end');
    cookie = '';
    await auth(owner.pin);
    assert.equal((await request('/change-pin', { id, pin: '1111', newPin: '2345' })).status, 401);
    await auth(owner.pin, '0007');
    await end;
    assert.equal((await request('/api/state', {}, { cookie: first })).status, 401);
    assert.equal((await request('/login', owner)).status, 401);
    const changed = cookie;
    assert.equal((await request('/api/state', {})).status, 200);
    cookie = '';
    id = guest;
    for (let i = 1; i <= 5; i++)
      assert.equal((await request('/login', { id, pin: '1111' })).status, i < 5 ? 401 : 429);
    assert.equal((await request('/login', { id, pin: '9876' })).status, 429);
    now += 61000;
    await auth('9876');
    const state = await request('/api/state', {}, { 'x-meetup-user': 'spoof', 'x-meetup-key': 'fake' });
    assert.equal(state.data.settings.name, 'Guest');
    assert.match((await request(loginPath, attempt)).data.error, /server owner/);
    assert.equal((await request(loginPath, attempt, { 'x-meetup-profile': 'default' })).status, 401);
    assert.equal((await request('/api/state', {}, { 'x-meetup-profile': 'default' })).status, 401);
    assert.equal((await request('/api/deployPreview', {})).status, 400);
    assert.equal(
      (await request('/add-profile', { id, pin: '9876', name: 'Other', newPin: '6767' })).status,
      403,
    );
    assert.equal((await request('/logout-all', {})).status, 200);
    assert.equal((await request('/api/state', {})).status, 401);
    id = 'default';
    cookie = changed;
    assert.equal((await request('/api/state', {})).status, 200);
    assert.equal((await request('/logout', {})).status, 200);
    assert.equal((await request('/api/state', {})).status, 401);
    await auth('0007');
    now += 301000;
    assert.equal((await request('/api/state', {})).status, 401);
  },
);
