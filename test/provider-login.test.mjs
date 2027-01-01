import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { setTimeout as wait } from 'node:timers/promises';
import { providerLogin, promptFrom } from '../provider-login.mjs';

const url =
  'https://claude.com/cai/oauth/authorize?state=abc&client_id=example&response_type=code&code_challenge=example&code_challenge_method=S256&redirect_uri=https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback';
const codePrompt = url + '\nPaste code here if prompted > ';
const device = '1. https://auth.openai.com/codex/device\n2. Enter this code\n  \x1b[33mABCD-12345\x1b[0m\n';
function fixture(t, options = {}) {
  const child = new EventEmitter();
  Object.assign(child, { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
  const login = providerLogin({ start: () => child, check: async () => true, ...options });
  t.after(login.stop);
  const { id } = login.handle({ op: 'start', provider: options.provider || 'claude' });
  const send = (op, code) => login.handle({ op, id, code });
  return { child, login, send };
}

test('accept only matching provider consent pages and callback destinations', () => {
  assert.deepEqual(promptFrom('claude', codePrompt), { url });
  for (const bad of [
    'http://claude.com',
    'https://claude.com.example.org',
    'https://example.org@claude.com',
    'https://claude.com:4011',
  ]) {
    assert.equal(promptFrom('claude', codePrompt.replace('https://claude.com', bad)), undefined);
  }
  assert.equal(promptFrom('claude', codePrompt.replace('platform.claude.com', 'example.org')), undefined);
  assert.equal(promptFrom('claude', codePrompt.replace('S256', 'plain')), undefined);
  assert.equal(promptFrom('claude', codePrompt.replace('state=abc', 'state=abc&state=other')), undefined);
  assert.equal(promptFrom('gemini', codePrompt), undefined);
  const google = codePrompt
    .replace('claude.com/cai/oauth/authorize', 'accounts.google.com/o/oauth2/auth')
    .replace('platform.claude.com%2Foauth%2Fcode%2Fcallback', 'antigravity.google%2Foauth-callback')
    .replace('Paste code here if prompted', 'Paste the authorization code (or full callback URL)');
  assert.ok(promptFrom('gemini', google));
  assert.equal(promptFrom('chatgpt', device).deviceCode, 'ABCD-12345');
});

test('a single-use sign-in writes one line to stdin, then verifies before returning success', async (t) => {
  let connected;
  const { login, child, send } = fixture(t, {
    connected: (id) => {
      connected = id;
    },
  });
  assert.throws(() => login.handle({ op: 'poll', id: 'not-this-tab' }), /expired/);
  assert.throws(() => login.handle({ op: 'start', provider: 'gemini' }), /already open/);
  assert.throws(() => login.handle({ op: 'start', provider: 'constructor' }), /supported/);
  child.stderr.write('private diagnostic\n' + codePrompt.slice(0, 100));
  assert.equal(send('poll').phase, 'starting');
  child.stderr.write(codePrompt.slice(100));
  assert.equal(send('poll').phase, 'code');
  for (const bad of ['x', 'fake-code\nnext', 'https://invalid.test/code', 42, 'x'.repeat(2050)])
    assert.throws(() => send('submit', bad), /complete code/);
  const code = 'sample#auth-state';
  const response = send('submit', code);
  assert.equal(response.phase, 'verifying');
  assert.equal(response.url, undefined);
  assert.equal(child.stdin.read().toString(), code + '\n');
  assert.throws(() => send('submit', code), /not waiting/);
  child.stdout.write('sensitive output ' + code);
  child.emit('close', 0);
  assert.equal(connected, undefined);
  await wait(0);
  assert.equal(connected, 'claude');
  assert.equal(send('poll').phase, 'connected');
  assert.doesNotMatch(JSON.stringify(send('poll')), /sample|diagnostic|oauth/);
});

test('cancel, failed login, a missing executable and timeout never return client diagnostics', async (t) => {
  const cancelled = fixture(t);
  cancelled.send('cancel');
  assert.ok(cancelled.child.stdin.destroyed);
  assert.throws(() => cancelled.send('poll'), /expired/);
  const failed = fixture(t);
  failed.child.stderr.write('secret');
  failed.child.emit('close', 1);
  assert.equal(failed.send('poll').phase, 'failed');
  assert.doesNotMatch(JSON.stringify(failed.send('poll')), /secret/);
  const missing = fixture(t);
  missing.child.emit('error', Error('private'));
  assert.equal(missing.send('poll').phase, 'failed');
  const timed = fixture(t, { ttl: 15 });
  timed.child.stdout.write(codePrompt);
  await wait(45);
  assert.equal(timed.send('poll').phase, 'expired');
  assert.equal(timed.send('poll').url, undefined);
  assert.ok(timed.child.stdin.destroyed);
});
test('device login requires no pasted code and failed verification never counts as connected', async (t) => {
  const { child, send } = fixture(t, { provider: 'chatgpt', check: async () => false });
  child.stdout.write(device);
  assert.equal(send('poll').phase, 'device');
  assert.throws(() => send('submit', 'example'), /not waiting/);
  child.emit('close', 0);
  await wait(0);
  assert.equal(send('poll').phase, 'unverified');
  assert.equal(send('poll').deviceCode, undefined);
});

test('auth recovery follows the device, provider and time of failure', async () => {
  const { resolvedLogin } = await import('../account-health.mjs');
  const m = { by: 'claude', error: 'Sign-in required.', status: 'failed', finishedAt: 50 };
  const server = { claude: { connected: 60 } };
  assert.ok(resolvedLogin(m, server, {}));
  assert.ok(!resolvedLogin({ ...m, execution: 'Mac' }, server, {}));
  assert.ok(!resolvedLogin({ ...m, by: 'gemini' }, server, {}));
  assert.ok(!resolvedLogin({ ...m, error: 'Quota exceeded' }, server, {}));
  assert.ok(!resolvedLogin({ ...m, finishedAt: 61 }, server, {}));
  assert.ok(resolvedLogin({ ...m, execution: 'Mac' }, {}, { claude: { last: 80 } }));
});
