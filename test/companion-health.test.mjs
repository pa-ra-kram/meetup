import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createBridge, validShare } from '../bridge.mjs';
import { inventory, monitor } from '../companion-health.mjs';

test('one missing folder and failed discovery recover without leaking local data', async () => {
  const config = {
    shares: { main: { path: process.cwd(), write: true }, other: { path: import.meta.dirname } },
    freecad: '/private/example',
  };
  let now = 0, probes = 0;
  const inspect = () => inventory(config, path => {
    if (!now && path === import.meta.dirname) throw Error('private error');
    return path;
  }, validShare);
  const m = monitor(config, inspect, { chatgpt: process.execPath, gemini: '/missing/agy' }, async () => {
    if (++probes === 1) throw Error('private error');
    return [{ name: 'get_object' }];
  }, () => now);
  const first = m.poll();
  assert.equal(first.health.cad, 'checking');
  assert.deepEqual(first.shares, [{ name: 'main', write: true, freecad: false }]);
  assert.deepEqual(first.health.unavailable, ['other']);
  assert.deepEqual(first.health.providers, { chatgpt: true, gemini: false });
  await m.refresh();
  assert.equal(m.poll().health.cad, 'unavailable');
  assert.equal(probes, 1);
  assert.ok(!JSON.stringify(m.poll()).includes('/'));
  now = 60000;
  await m.refresh();
  assert.deepEqual(m.poll().health.unavailable, []);
  assert.equal(m.poll().shares.length, 2);
  assert.equal(m.poll().health.cad, 'available');
  assert.equal(m.poll().tools[0].name, 'get_object');
});

test('bridge bounds health, tracks work, rejects incompatible dispatch and accepts legacy polls', async () => {
  const b = createBridge('');
  const res = new EventEmitter();
  const legacy = { kind: 'poll', shares: [{ name: 'main', write: false }] };
  const project = { root: 'mac:main', id: 'demo' };
  const health = {
    unavailable: ['other', '/private'], providers: { chatgpt: false, secret: '/private' },
    revision: '/private', version: '/private', error: '/private', capacity: 2,
  };
  const poll = b.exchange({ ...legacy, protocol: 1, health }, res);
  assert.equal(b.info().health.degraded, true);
  assert.deepEqual(b.info().health.unavailable, ['other']);
  assert.ok(!JSON.stringify(b.info()).includes('/private'));
  const work = b.call(project, 'inventory');
  const job = await poll;
  assert.equal(b.info().active, 1);
  await b.exchange({ kind: 'result', id: job.id, value: 42 }, res);
  assert.equal(await work, 42);
  assert.equal(b.info().active, 0);
  const queued = b.call(project, 'inventory');
  assert.deepEqual(await b.exchange({ ...legacy, protocol: 2 }, res), { incompatible: true });
  await assert.rejects(queued, /Incompatible/);
  assert.throws(() => b.call(project, 'inventory'), /Incompatible/);
  for (let i = 0; i < 5; i++) {
    const waiting = b.exchange(legacy, res);
    res.emit('close');
    await waiting;
    assert.equal(b.info().incompatible, false);
    assert.equal(b.info().health, undefined);
    b.stop();
  }
  assert.ok(b.info().lastSeen);
  assert.equal(b.info().history.length, 8);
  b.revoke();
  assert.equal(b.info().lastSeen, undefined);
  assert.deepEqual(b.info().history, []);
});

test('withdrawn shares cannot receive queued work and uptime updates are bounded', async () => {
  let changes = 0;
  const b = createBridge('', () => changes++);
  const res = new EventEmitter();
  const shares = [{ name: 'main', write: true }];
  async function poll(uptime, list = shares) {
    const response = b.exchange({ kind: 'poll', protocol: 1, shares: list, health: { uptime } }, res);
    res.emit('close');
    assert.deepEqual(await response, {});
  }
  await poll(1);
  const before = changes;
  await poll(13);
  assert.equal(changes, before);
  await poll(61);
  assert.equal(changes, before + 1);
  const queued = b.call({ root: 'mac:main', id: 'demo' }, 'prepare');
  await poll(62, []);
  await assert.rejects(queued, /unavailable/);
  assert.deepEqual(b.info().shares, []);
  b.stop();
});

test('a lost progress update recovers without losing new text or ignoring cancellation', async t => {
  const { jobHeartbeat } = await import('../companion-health.mjs');
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const ctl = new AbortController(), seen = [];
  const beat = jobHeartbeat(ctl, async body => {
    seen.push(body);
    if (seen.length === 1) throw Error('offline');
    return { cancel: seen.length === 3 };
  }, 'job');
  t.after(beat.stop);
  beat.report('old', 'test');
  t.mock.timers.tick(1500);
  beat.report('new');
  await Promise.resolve();
  assert.equal(ctl.signal.aborted, false);
  t.mock.timers.tick(1500);
  await Promise.resolve();
  assert.deepEqual(seen[1], { kind: 'progress', id: 'job', text: 'new', activity: 'test' });
  t.mock.timers.tick(1500);
  await Promise.resolve();
  assert.equal(ctl.signal.aborted, true);
});

test('a stalled heartbeat is bounded, revocation stops immediately, cleanup disarms the deadline', async t => {
  const { jobHeartbeat } = await import('../companion-health.mjs');
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const stalled = new AbortController(), revoked = new AbortController(), complete = new AbortController();
  const beat = jobHeartbeat(stalled, () => new Promise(() => {}), 'stalled');
  const rejected = jobHeartbeat(revoked, async () => { throw { status: 403 }; }, 'revoked');
  jobHeartbeat(complete, async () => ({}), 'done').stop();
  t.mock.timers.tick(1500);
  await Promise.resolve();
  assert.equal(revoked.signal.aborted, true);
  assert.equal(stalled.signal.aborted, false);
  t.mock.timers.tick(22500);
  assert.equal(stalled.signal.aborted, true);
  assert.equal(complete.signal.aborted, false);
  beat.stop();
  rejected.stop();
});

test('delivery retries the same result on temporary failures only', async () => {
  const { deliverResult } = await import('../companion-health.mjs');
  const result = { kind: 'result', id: 'one' };
  for (const [status, attempts] of [[503, 3], [401, 1]]) {
    const seen = [];
    await assert.rejects(deliverResult(async body => {
      seen.push(body);
      throw Object.assign(Error('unavailable'), { status });
    }, result, async () => {}));
    assert.equal(seen.length, attempts);
    assert.ok(seen.every(body => body === result));
  }
});
