import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { beginGoogle, finishGoogle, readGoogle } from '../google-docs.mjs';

const client = { client_id: 'example', client_secret: 'private', callback: 'https://meet.example.org/oauth' };
const grant = { access_token: 'access', refresh_token: 'refresh', expires_in: 3600 };
const callback = p => new URLSearchParams({ state: p.state, code: 'code' });
const connect = (result = grant) => {
  const p = beginGoogle(client);
  return finishGoogle(client, p, callback(p), async () => Response.json(result));
};
const paragraph = content => ({ paragraph: { elements: [{ textRun: { content } }] } });
const tab = (title, content, childTabs) => ({ title, documentTab: { body: { content } }, childTabs });
const doc = { title: 'Sample', tabs: [tab('First', [paragraph('One\n')], [
  tab('Child', [{ table: { tableRows: [{ tableCells: [{ content: [paragraph('A')] },
    { content: [paragraph('B')] }] }] } }]),
]), tab('Last', [paragraph('Two')])] };

test('authorization uses Docs read-only scope, state, PKCE and a fixed callback', async () => {
  const p = beginGoogle(client);
  const url = new URL(p.url);
  assert.equal(url.origin, 'https://accounts.google.com');
  assert.equal(url.searchParams.get('scope'), 'https://www.googleapis.com/auth/documents.readonly');
  assert.equal(url.searchParams.get('redirect_uri'), client.callback);
  assert.equal(url.searchParams.get('code_challenge'), createHash('sha256').update(p.verifier).digest('base64url'));
  assert.equal(url.searchParams.get('state'), p.state);
  assert.ok(!p.url.includes('private') && !p.url.includes(p.verifier));
  let exchange;
  const c = await finishGoogle(client, p, callback(p), async (url, options) => {
    exchange = { url, options };
    return Response.json(grant);
  });
  assert.equal(exchange.url, 'https://oauth2.googleapis.com/token');
  assert.equal(exchange.options.body.get('code_verifier'), p.verifier);
  assert.equal(exchange.options.redirect, 'error');
  assert.equal(c.tools[0].annotations.readOnlyHint, true);
  assert.equal(c.refresh, 'refresh');
  assert.equal(JSON.stringify(c).includes('"access"'), false);
});

test('wrong, cancelled or expired sign-in never exchanges a code and excess scopes fail closed', async () => {
  const p = beginGoogle(client);
  let calls = 0;
  const send = async () => { calls++; return Response.json(grant); };
  await assert.rejects(finishGoogle(client, p, callback(beginGoogle(client)), send), /expired/);
  await assert.rejects(finishGoogle(client, p, new URLSearchParams({ state: p.state }), send), /cancelled/);
  await assert.rejects(finishGoogle(client, { ...p, expires: 0 }, callback(p), send), /expired/);
  assert.equal(calls, 0);
  await assert.rejects(connect({ ...grant, scope: 'drive' }), /authorization failed/);
  await assert.rejects(connect({ access_token: 'access' }), /offline access/);
});

test('reads nested tabs and tables only from the Docs API', async () => {
  const c = await connect();
  let request;
  const result = await readGoogle(client, c, {
    document: 'https://docs.google.com/document/u/1/d/abc-123_X/edit?usp=sharing#foo',
  }, async (url, options) => {
    request = { url, options };
    return Response.json(doc);
  });
  assert.equal(request.url, 'https://docs.googleapis.com/v1/documents/abc-123_X?includeTabsContent=true&suggestionsViewMode=PREVIEW_WITHOUT_SUGGESTIONS');
  assert.equal(request.options.headers.Authorization, 'Bearer access');
  assert.equal(request.options.redirect, 'error');
  assert.match(JSON.parse(result).text, /First.*One.*Child.*A\tB.*Last.*Two/s);
});

test('invalid links, fields, offsets and changed client do not send credentials', async () => {
  const c = await connect();
  let calls = 0;
  const send = async () => { calls++; return Response.json(doc); };
  for (const args of [{ document: 'https://docs.google.com.example.com/document/d/id' },
    { document: '../id' }, { document: 'abc', offset: -1 }, { document: 'abc', url: 'other' }])
    await assert.rejects(readGoogle(client, c, args, send), /Google Docs link/);
  await assert.rejects(readGoogle({ ...client, client_id: 'other' }, c, { document: 'abc' }, send), /configuration/);
  assert.equal(calls, 0);
});

test('restored connection refreshes on demand, retries a 401 once and paginates text', async () => {
  const c = structuredClone(await connect());
  const calls = [];
  const send = async (url, options) => {
    calls.push(options.body?.get('refresh_token') || options.headers.Authorization);
    if (options.body) return Response.json({ access_token: 'new' + calls.length, expires_in: 3600 });
    if (calls.length === 2) return new Response('', { status: 401 });
    return Response.json({ tabs: [tab('Long', [paragraph('x'.repeat(17000))])] });
  };
  const page = JSON.parse(await readGoogle(client, c, { document: 'abc' }, send));
  assert.equal(page.nextOffset, 16000);
  const last = JSON.parse(await readGoogle(client, c, { document: 'abc', offset: page.nextOffset }, send));
  assert.equal(last.nextOffset, null);
  assert.equal(page.text + last.text, '[Tab: Long]\n' + 'x'.repeat(17000) + '\n');
  assert.deepEqual(calls, ['refresh', 'Bearer new1', 'refresh', 'Bearer new3', 'Bearer new3']);
});

test('provider error bodies stay private', async () => {
  const c = await connect();
  await assert.rejects(readGoogle(client, c, { document: 'abc' },
    async () => new Response('private details', { status: 403 })),
    e => /account access/.test(e.message) && !e.message.includes('private'));
});
