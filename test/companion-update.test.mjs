import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { createBridge } from '../bridge.mjs';
import { activate, awaitIdle, awaitStopped, exclusiveInstall, pauseForInstall, shutdownPid } from '../companion-update.mjs';

test('shutdown refuses unknown or changed PID before bootout', async () => {
  for (const pid of [undefined, NaN, 0, -1, 1.5, 2 ** 32, '42'])
    assert.throws(() => shutdownPid(pid), /PID/);
  assert.equal(shutdownPid(42), 42);
  assert.equal(shutdownPid(42, 42), 42);
  const service = {
    loaded: () => true,
    stop: expected => shutdownPid(43, expected),
    start: assert.fail,
  };
  await assert.rejects(activate([], service, async () => 42), /Original files unchanged.*lock retained/);
});

test('shutdown requires launchd removal and process exit', async () => {
  await assert.rejects(awaitStopped(() => true, () => false, 0), /shutdown/);
  await assert.rejects(awaitStopped(() => false, () => true, 0), /shutdown/);
  await awaitStopped(() => false, () => false, 0);
});

test('shutdown rejection prevents candidate replacement', async () => {
  const service = {
    loaded: () => true,
    async stop() { throw Error('Still running'); },
    start: assert.fail,
  };
  await assert.rejects(activate([], service, async () => {}), /Original files unchanged.*lock retained/);
});

test('legacy migration restores both files after candidate shutdown and preserves offline state', async t => {
  const disk = new Map([['bundle', 'old'], ['plist', 'old config'], ['newBundle', 'new'], ['newPlist', 'new config']]);
  let live = false, starts = 0;
  t.mock.method(fs, 'existsSync', path => disk.has(path));
  t.mock.method(fs, 'copyFileSync', (from, to) => disk.set(to, disk.get(from)));
  t.mock.method(fs, 'renameSync', (from, to) => {
    assert.equal(live, false);
    disk.set(to, disk.get(from));
    disk.delete(from);
  });
  const service = {
    loaded: () => live,
    async stop() { await Promise.resolve(); live = false; },
    start() { starts++; live = true; },
  };
  await assert.rejects(activate([['bundle', 'newBundle'], ['plist', 'newPlist']], service,
    async () => { throw Error('Candidate verification failed'); }), /restored.*remains offline/);
  assert.equal(starts, 1);
  assert.equal(live, false);
  assert.equal(disk.get('bundle'), 'old');
  assert.equal(disk.get('plist'), 'old config');
});

test('maintenance drains sent work, rejects queued work and resumes on poll', async () => {
  const b = createBridge('');
  const res = new EventEmitter();
  const offer = { kind: 'poll', protocol: 1, shares: [{ name: 'main', write: true }] };
  const project = { root: 'mac:main', id: 'demo' };
  const drain = () => b.exchange({ kind: 'maintenance', protocol: 1 }, res);
  assert.equal((await b.exchange({ kind: 'verify' }, res)).maintenanceProtocol, 1);
  assert.equal(b.info().online, false);
  const poll = b.exchange(offer, res);
  const running = b.call(project, 'apply');
  const job = await poll;
  const queued = b.call(project, 'check');
  assert.equal((await drain()).idle, false);
  await assert.rejects(queued, /update/);
  assert.throws(() => b.call(project, 'apply'), /update/);
  await b.exchange({ kind: 'result', id: job.id, value: 42 }, res);
  assert.equal(await running, 42);
  assert.equal((await drain()).idle, true);
  assert.equal(b.info().maintenance, true);
  const resumed = b.exchange(offer, res);
  res.emit('close');
  await resumed;
  assert.equal(b.info().maintenance, false);
  b.stop();
});

function fixture(t) {
  const base = fs.mkdtempSync(join(tmpdir(), 'meetup-update-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  return base;
}

test('only a drained local process with matching nonce, pid and hash can acknowledge', async t => {
  const base = fixture(t);
  const exchange = async () => ({ maintenanceProtocol: 1, idle: true });
  const pid = () => process.pid;
  await exclusiveInstall(base, async drain => {
    await assert.rejects(exclusiveInstall(base, drain), { code: 'EEXIST' });
    const nonce = drain();
    await pauseForInstall(base, 'bundle', new Set([1]), exchange);
    await assert.rejects(awaitIdle(base, nonce, pid, 'bundle', 0), /idle/);
    await pauseForInstall(base, 'bundle', new Set(), exchange);
    await assert.rejects(awaitIdle(base, 'old', pid, 'bundle', 0), /idle/);
    await assert.rejects(awaitIdle(base, nonce, () => 0, 'bundle', 0), /idle/);
    await assert.rejects(awaitIdle(base, nonce, pid, 'other', 0), /idle/);
    await awaitIdle(base, nonce, pid, 'bundle', 0);
  });
  assert.equal(await pauseForInstall(base, 'bundle', new Set(), exchange), false);
});

for (const failure of ['busy', 'rename', 'bootstrap', 'verification', 'none']) {
  test('LaunchAgent transaction - ' + failure, async t => {
    const base = fixture(t);
    const files = ['bundle', 'plist'].map(name => {
      const target = join(base, name);
      fs.writeFileSync(target, 'old-' + name);
      if (failure !== 'rename' || name !== 'plist') fs.writeFileSync(target + '.new', 'new-' + name);
      return [target, target + '.new'];
    });
    let live = true, starts = 0, stops = 0;
    const service = {
      loaded: () => live,
      stop() { live = false; stops++; },
      start() {
        if (++starts === 1 && failure === 'bootstrap') throw Error('bootstrap');
        live = true;
      },
    };
    const attempt = activate(files, service, async candidate => {
      if (failure === 'busy' || (candidate && failure === 'verification')) throw Error(failure);
    });
    if (failure === 'none') await attempt;
    else await assert.rejects(attempt, failure === 'busy' ? /busy/ : /restored/);
    assert.equal(live, true);
    assert.equal(stops, failure === 'busy' ? 0 : failure === 'verification' ? 2 : 1);
    for (const [target] of files) {
      const name = target.split('/').at(-1);
      assert.equal(fs.readFileSync(target, 'utf8'), (failure === 'none' ? 'new-' : 'old-') + name);
      if (failure !== 'busy') assert.equal(fs.readFileSync(target + '.previous', 'utf8'), 'old-' + name);
    }
  });
}

test('unconfirmed candidate stop leaves maintenance locked and preserves backups', async t => {
  const base = fixture(t);
  const target = join(base, 'bundle');
  fs.writeFileSync(target, 'old');
  fs.writeFileSync(target + '.new', 'new');
  let stops = 0;
  const service = {
    loaded: () => true,
    stop() { if (++stops === 2) throw Error('stop failed'); },
    start() {},
  };
  await assert.rejects(exclusiveInstall(base, async drain => {
    drain();
    await activate([[target, target + '.new']], service, async candidate => {
      if (candidate) throw Error('unverified');
    });
  }), /Maintenance lock retained/);
  assert.ok(fs.readFileSync(join(base, 'install.lock'), 'utf8'));
  assert.equal(fs.readFileSync(target, 'utf8'), 'new');
  assert.equal(fs.readFileSync(target + '.previous', 'utf8'), 'old');
});
