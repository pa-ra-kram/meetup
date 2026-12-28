import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gateway } from '../gateway.mjs';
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
  'owner sessions survive gateway restart, isolate headers and revoke open streams',
  { skip: !!process.env.MEETUP_TEST_PORT, timeout: 12000 },
  async (t) => {
    const dir = fs.mkdtempSync(join(tmpdir(), 'meetup-gate-'));
    const host = 'chat.example.test',
      origin = 'https://' + host;
    const server = http
      .createServer((req, res) => {
        if (req.url.startsWith('/events')) return res.write('data: hello\n\n');
        res.end(JSON.stringify(req.headers));
      })
      .listen(0, '127.0.0.1');
    await once(server, 'listening');
    let now = 1234,
      proxy;
    t.after(() => {
      proxy.closeAllConnections();
      proxy.close();
      server.closeAllConnections();
      server.close();
      fs.rmSync(dir, { recursive: true, force: true });
    });
    const start = async () => {
      proxy = gateway(
        {
          host,
          origin,
          owner: 'test',
          key: 'a'.repeat(64),
          passwordHash: createHash('sha256').update('example').digest('hex'),
          backendPort: server.address().port,
          lifetime: 30,
        },
        dir,
        () => now,
      ).listen(0, '127.0.0.1');
      await once(proxy, 'listening');
    };
    await start();
    let cookie = '';
    function request(path, body, extra = {}) {
      return new Promise((resolve, reject) => {
        const req = http.request(
          {
            hostname: '127.0.0.1',
            port: proxy.address().port,
            method: body === undefined ? 'GET' : 'POST',
            path,
            headers: {
              host,
              origin,
              cookie,
              'x-forwarded-proto': 'https',
              'content-type': 'application/x-www-form-urlencoded',
              'x-meetup-profile': 'default',
              ...extra,
            },
          },
          resolve,
        );
        req.on('error', reject);
        req.end(body);
      });
    }
    const login = async () => {
      const res = await request('/login', 'password=example');
      assert.equal(res.statusCode, 303);
      const value = res.headers['set-cookie'][0];
      assert.match(value, /Secure; HttpOnly; SameSite=Lax/);
      cookie = value.split(';')[0];
      res.resume();
    };
    assert.equal((await request('/api/state', '{}')).statusCode, 401);
    assert.equal(
      (await request('/login', 'password=example', { origin: 'https://other.example.test' })).statusCode,
      403,
    );
    assert.equal((await request('/login', 'password=wrong')).statusCode, 401);
    await login();
    proxy.closeAllConnections();
    proxy.close();
    await once(proxy, 'close');
    await start();
    assert.equal((await request('/api/state', '{}', { 'x-meetup-profile': 'other' })).statusCode, 403);
    const result = await request('/api/state', '{}', { 'x-meetup-user': 'spoof', authorization: 'secret' });
    let body = '';
    for await (const chunk of result) body += chunk;
    const headers = JSON.parse(body);
    assert.equal(headers['x-meetup-user'], 'test');
    assert.equal(headers.authorization, undefined);
    assert.equal(headers.cookie, undefined);
    const stream = await request('/events?profile=default');
    stream.resume();
    const end = once(stream, 'end');
    assert.equal((await request('/logout', '')).statusCode, 303);
    await end;
    assert.equal((await request('/api/state', '{}')).statusCode, 401);
    await login();
    now += 31000;
    assert.equal((await request('/api/state', '{}')).statusCode, 401);
  },
);
