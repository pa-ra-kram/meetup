import test from 'node:test';
import assert from 'node:assert/strict';
import { proxyAccess, allowRequest } from '../access.mjs';
import { eventNotice, geminiStatus, connectionNotice, quotaNotice } from '../account-health.mjs';

const local = 'http://127.0.0.1:4317';
const origin = 'https://chat.example.test';
const key = 'a'.repeat(64);
const owner = 'owner';
const access = proxyAccess({ origin, owner, key });
const headers = {
  host: 'chat.example.test', origin, 'x-meetup-profile': 'default',
  'x-meetup-user': owner, 'x-forwarded-proto': 'https', 'x-meetup-key': key,
};
const check = (path, override = {}, method = 'POST') =>
  allowRequest(access, local, method, new URL(path, origin), { ...headers, ...override });

test('proxy needs an exact configured origin, authenticated owner and separate proxy key', () => {
  assert.equal(check('/api/state'), true);
  for (const override of [
    { host: 'elsewhere.test' }, { origin: 'null' }, { origin: undefined }, { origin: local },
    { 'x-meetup-user': 'guest' }, { 'x-meetup-user': undefined }, { 'x-forwarded-proto': 'http' },
    { 'x-meetup-key': undefined }, { 'x-meetup-key': 'b'.repeat(64) },
    { 'x-meetup-profile': undefined }, { 'x-meetup-profile': 'family' },
  ]) assert.equal(check('/api/state', override), false);
  for (const path of ['/api/create-profile', '/api/profiles', '//elsewhere.test/api/state'])
    assert.equal(check(path), false);
  for (const bad of [{ origin: local }, { origin: origin + '/path' }, { key: 'abc' }, { owner: '' }])
    assert.throws(() => proxyAccess({ origin, owner, key, ...bad }));
});

test('stream and OAuth require proxy authentication, stream is profile bound', () => {
  for (const path of ['/events?profile=default', '/oauth?state=abc', '/']) {
    assert.equal(check(path, { origin: undefined }, 'GET'), true);
    assert.equal(check(path, { 'x-meetup-key': undefined }, 'GET'), false);
  }
  assert.equal(check('/events?profile=family', {}, 'GET'), false);
  assert.equal(check('/events?profile=default', { origin: local }, 'GET'), false);
});

test('local mode excludes proxy traffic, server mode retains only local startup probes', () => {
  const direct = { host: new URL(local).host };
  const request = (policy, path, method, extra) => allowRequest(policy, local, method,
    new URL(path, policy?.origin || local), { ...direct, ...extra });
  assert.ok(request(null, '/api/state', 'POST', { origin: local }));
  assert.equal(request(null, '/api/state', 'POST', { 'x-forwarded-for': 'client' }), false);
  assert.equal(request(null, '/api/state', 'POST', headers), false);
  assert.equal(request(access, '/api/state', 'POST'), false);
  assert.equal(request(access, '/events?profile=default', 'GET'), false);
  assert.equal(request(access, '/oauth', 'GET'), false);
  assert.ok(request(access, '/api/version', 'POST'));
  assert.ok(request(access, '/app.js', 'GET'));
});

test('provider notices require reported quota or an explicit rate limit event', () => {
  assert.equal(quotaNotice(21), '');
  assert.match(quotaNotice(20), /Low quota/);
  assert.match(quotaNotice(5), /Very low/);
  assert.match(quotaNotice(0), /Limit reached/);
  assert.equal(eventNotice('chatgpt', { usage: { total_tokens: 900000 } }), '');
  assert.match(eventNotice('chatgpt', { type: 'token_count', rate_limits: {
    primary: { used_percent: 50 }, secondary: { used_percent: 97, resets_at: 4000000000 },
  } }), /3% remaining.*Reset/);
  assert.match(eventNotice('claude', { type: 'rate_limit_event',
    rate_limit_info: { status: 'rejected' } }), /Limit reached/);
  assert.match(geminiStatus('Gemini Models\tDaily\t4%'), /Very low/);
  assert.match(geminiStatus('Gemini Models\tDaily\t99% used'), /unknown/);
});

test('OAuth migration and expiry notices never include credentials', () => {
  const c = { registration: {}, tokens: { access_token: 'private' }, tokenExpires: 100 };
  assert.match(connectionNotice(c, origin), /Address changed/);
  assert.equal(connectionNotice(c, local, 50), '');
  assert.equal(connectionNotice(c, local, 101), 'Sign-in expired. Reconnect.');
  c.tokens.refresh_token = 'private';
  assert.equal(connectionNotice(c, local, 101), 'Refresh due on next use');
  assert.match(connectionNotice({ nonce: 'abc', expires: 10 }, origin, 11), /expired/);
});
