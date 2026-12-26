import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recipients, defaults, requestFrom, promptFor } from '../core.mjs';
import { randomInt } from 'node:crypto';

const tmp = fs.mkdtempSync(join(tmpdir(), 'meetup-test-'));
process.env.MEETUP_HOME = join(tmp, 'data');
const { start } = await import('../server.mjs');
const { fileAction, catalog, mcp } = await import('../tools.mjs');
const port = randomInt(40000, 50000),
  origin = 'http://127.0.0.1:' + port;
let server, room;
const calls = [];
const fixture = '```meetup\n{"tool":"files.write","args":{"path":"note.txt","content":"New version"}}\n```';
async function fake(id, prompt, settings, images, signal, update) {
  calls.push({ id, prompt, settings });
  if (prompt.endsWith('WAIT"}'))
    await new Promise((res, rej) => signal.addEventListener('abort', () => rej(Error('stopped'))));
  if (prompt.endsWith('WRITE"}')) return { text: fixture };
  if (prompt.endsWith('FAIL"}')) throw Error('Unavailable');
  update('Thinking');
  return { text: 'From ' + id + ' @claude' };
}
async function api(action, b = {}, headers = {}) {
  const res = await fetch(origin + '/api/' + action, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Meetup': '1', Connection: 'close', ...headers },
    body: JSON.stringify({ room, ...b }),
  });
  const value = await res.json();
  if (!res.ok) throw Error(value.error);
  return value;
}
async function launch() {
  server = start(port, fake);
  await once(server, 'listening');
}
async function shutdown() {
  const done = once(server, 'close');
  server.stop();
  await done;
}
before(async () => {
  await launch();
  room = (await api('state')).rooms[0].id;
});
after(async () => {
  await shutdown();
  fs.rmSync(tmp, { recursive: true, force: true });
});
test('mentions skip email, URLs, escaped, quoted and code blocks', () => {
  assert.deepEqual(
    recipients(
      'dev@claude.org `@chatgpt`\n> @all\n```\n@claude\n```\nhttps://a.co/@gemini \\@all @claudex @unknown',
    ),
    [],
  );
  assert.deepEqual(recipients('Hey @ChatGPT! @codex, @gemini'), ['chatgpt', 'gemini']);
  assert.equal(recipients('@all @claude').length, 3);
});
test('new participant sees even the earliest notes, speakers and approved context, never raw exports', async () => {
  await api('settings', {
    settings: { profile: 'Background', memory: 'Personal facts', imports: { gemini: 'Do not send' } },
  });
  for (let n = 0; n < 33; n++) await api('send', { text: 'Note number ' + n });
  assert.equal(calls.length, 0);
  for (const text of ['Hey @chatgpt Build it', '@gemini review', '@chatgpt', '@claude, what do you think?'])
    await api('send', { text });
  assert.deepEqual(
    calls.map((c) => c.id),
    ['chatgpt', 'gemini', 'chatgpt', 'claude'],
  );
  const prompt = calls.at(-1).prompt;
  for (const s of [
    'Note number 0',
    'Background',
    'Personal facts',
    '"speaker":"Gemini"',
    '"speaker":"ChatGPT"',
    '"speaker":"You"',
    '"text":"@chatgpt"',
  ])
    assert.ok(prompt.includes(s), s);
  assert.ok(!prompt.includes('Do not send'));
  assert.equal((await api('chat')).messages.length, 41);
});
test('parallel, blind and sequential paths preserve distinct visibility', async () => {
  await api('send', { text: '@all opinions', blind: true });
  for (const c of calls.slice(-3)) assert.doesNotMatch(c.prompt, /From |Note number/);
  await api('send', { text: '@claude @gemini review', mode: 'sequential', blind: true });
  assert.match(calls.at(-1).prompt, /From claude/);
  const r = await api('chat');
  assert.equal(r.messages.at(-1).status, 'done');
});
test('provider failure, cancellation, restart and editing preserve history', async () => {
  await api('send', { text: '@claude FAIL' });
  assert.equal((await api('chat')).messages.at(-1).status, 'failed');
  await api('send', { text: '@gemini WAIT' });
  await assert.rejects(api('send', { text: 'next' }), /responding/);
  await api('stop');
  const r = await api('chat');
  assert.equal(r.messages.at(-1).status, 'stopped');
  await api('send', { edit: r.messages.at(-2).id, text: 'replacement' });
  await shutdown();
  await launch();
  assert.equal((await api('chat')).messages.at(-1).text, 'replacement');
});
test('context overflow is rejected, never silently shortened', () => {
  assert.throws(() => promptFor('claude', [], { text: 'a'.repeat(370000) }, defaults, {}, {}), /360 KB/);
});
test('cross-origin requests and missing app header rejected', async () => {
  await assert.rejects(api('state', {}, { Origin: 'https://example.org' }), /cross-origin/);
  await assert.rejects(api('state', {}, { 'X-Meetup': '' }), /Blocked/);
});
const root = join(tmp, 'project');
test('file reads and writes stay within the chosen folder', () => {
  fs.mkdirSync(root);
  fs.symlinkSync(tmp, join(root, 'link'));
  const req = requestFrom(fixture);
  assert.throws(() => fileAction({ root }, req), /disabled/);
  for (const path of ['../x', '.env', '/etc/passwd', 'link/secret', 'sub/.git/config'])
    assert.throws(() => fileAction({ root, write: true }, { ...req, args: { path, content: 'v' } }));
  assert.equal(
    catalog({ root }, []).some((t) => t.name === 'files.write'),
    false,
  );
});
test('write requires review and checks for changes between approval and commit', async () => {
  const p = await api('project', { project: { title: 'Test', root, write: true } });
  await api('room', { project: p.id, rules: 'Room rules', title: 'Task' });
  await api('send', { text: '@chatgpt WRITE' });
  const id = (await api('chat')).messages.at(-1).id;
  const preview = await api('tool', { id });
  const path = join(root, 'note.txt');
  assert.equal(fs.existsSync(path), false);
  fs.writeFileSync(path, 'User edit');
  await assert.rejects(api('tool', { id, approved: true, revision: preview.revision }), /changed/);
  assert.equal(fs.readFileSync(path, 'utf8'), 'User edit');
  const { revision } = await api('tool', { id });
  await api('tool', { id, approved: true, revision });
  assert.equal(fs.readFileSync(path, 'utf8'), 'New version');
  await assert.rejects(api('tool', { id, approved: true, revision }), /available/);
});
test('local MCP server discovery and invocation use real SDK transports', async () => {
  const c = { name: 'test', command: process.execPath, args: [join(import.meta.dirname, 'fixture.mjs')] };
  const result = await mcp(c, origin, () => {});
  assert.equal(result.count, 1);
  assert.match(await mcp(c, origin, () => {}, { request: { tool: 'test.echo', args: {} } }), /Fixture reply/);
});

test('silent notes override mentions and previews include attachments, not private drafts', async () => {
  const n = calls.length;
  await api('send', {
    text: 'example: @all',
    note: true,
    files: [{ name: 'source.txt', text: 'Attached facts' }],
  });
  assert.equal(calls.length, n);
  const ctx = await api('context', { text: '@claude' });
  assert.deepEqual(ctx.targets, ['claude']);
  assert.match(ctx.prompt, /Attached facts/);
  assert.doesNotMatch(ctx.prompt, /Do not send/);
});
test('a file proposal cannot be carried into another project', async () => {
  await api('send', { text: '@chatgpt WRITE' });
  const id = (await api('chat')).messages.at(-1).id;
  const p = await api('project', { project: { title: 'Other', root, write: true } });
  await api('room', { project: p.id, title: 'Other', rules: '' });
  await assert.rejects(api('tool', { id }), /access changed/);
});
test('CLI adapters read replies and token counts without exposing intermediate events', async () => {
  const { decode } = await import('../providers.mjs');
  assert.equal(
    decode('gemini', { event: 'result', result: { response: 'ok', status: 'SUCCESS' } }).text,
    'ok',
  );
  assert.equal(
    decode('chatgpt', { type: 'item.completed', item: { type: 'agent_message', text: 'ok' } }).text,
    'ok',
  );
  assert.equal(
    decode('claude', { type: 'result', result: 'ok', usage: { output_tokens: 7 } }).usage.output_tokens,
    7,
  );
  assert.deepEqual(
    decode('chatgpt', { type: 'item.completed', item: { type: 'reasoning', text: 'hidden' } }),
    {},
  );
});

test('model discovery excludes hidden Codex entries and non-Gemini providers', async () => {
  const { parseModels } = await import('../models.mjs');
  const models = parseModels(
    'chatgpt',
    JSON.stringify({
      models: [
        { slug: 'shown', visibility: 'list', supported_reasoning_levels: [{ effort: 'high' }] },
        { slug: 'internal', visibility: 'hide' },
      ],
    }),
  );
  assert.deepEqual(models, [{ id: 'shown', label: 'shown', efforts: ['high'] }]);
  assert.deepEqual(
    parseModels('gemini', 'gemini-test\tTest\nclaude-other\tOther\n').map((x) => x.id),
    ['gemini-test'],
  );
  const claude = parseModels(
    'claude',
    JSON.stringify({
      type: 'control_response',
      response: {
        response: {
          models: [{ value: 'default' }, { value: 'fable', description: 'Fable · Requires usage credits' }],
        },
      },
    }),
  );
  assert.equal(claude.length, 1);
  assert.ok(claude[0].credits);
});

test('a single turn can change the selected models without altering defaults or shared profile', async () => {
  const profile = (await api('state')).settings.profile;
  const models = { claude: 'sonnet', chatgpt: 'gpt-example', gemini: 'gemini-test-medium' };
  const effort = { chatgpt: 'high' };
  await api('settings', { settings: { models, effort } });
  const once = { models: { chatgpt: 'gpt-override', claude: 'haiku' }, effort: { chatgpt: 'low' } };
  await api('send', { text: '@all review', once, mode: 'sequential' });
  const replies = (await api('chat')).messages.slice(-3);
  assert.deepEqual(
    replies.map((r) => r.model),
    ['gpt-override', 'gemini-test-medium', 'haiku'],
  );
  assert.equal(replies[0].effort, 'low');
  assert.deepEqual(calls.at(-1).settings.models, { ...models, ...once.models });
  await api('send', { text: '@chatgpt' });
  assert.deepEqual(calls.at(-1).settings, { models, effort });
  assert.equal((await api('state')).settings.profile, profile);
  await assert.rejects(api('settings', { settings: { models: { claude: '--flag' } } }), /valid model/);
  await assert.rejects(
    api('send', { text: '@claude', once: { models: { claude: '--flag' } } }),
    /valid model/,
  );
});
