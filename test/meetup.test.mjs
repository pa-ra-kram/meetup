import { composerMode, workspaceMode } from '../intent.mjs';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recipients, defaults, requestFrom, promptFor } from '../core.mjs';
import { randomInt } from 'node:crypto';

const tmp = fs.mkdtempSync(join(fs.realpathSync(tmpdir()), 'meetup-test-'));
process.env.MEETUP_HOME = join(tmp, 'data');
const { start } = await import('../server.mjs');
const { fileAction, catalog, mcp } = await import('../tools.mjs');
const port = Number(process.env.MEETUP_TEST_PORT) || randomInt(40000, 50000),
  origin = 'http://127.0.0.1:' + port;
let server, room;
const calls = [];
const fixture = '```meetup\n{"tool":"files.write","args":{"path":"note.txt","content":"New version"}}\n```';
async function fake(id, prompt, settings, images, signal, update, runtime = {}) {
  calls.push({
    id,
    prompt,
    settings,
    runtime,
    snapshot:
      runtime.dir && fs.existsSync(join(runtime.dir, 'note.txt'))
        ? fs.readFileSync(join(runtime.dir, 'note.txt'), 'utf8')
        : undefined,
  });
  if (runtime.repair) {
    if (prompt.includes('REWRITE_SUITE')) fs.writeFileSync(join(runtime.dir, 'verify.js'), 'process.exit(0)');

    fs.writeFileSync(join(runtime.dir, 'note.txt'), 'Repaired');
    return { text: 'Repaired' };
  }
  if (runtime.routing) return { text: prompt.includes('UNCLEAR') ? 'unexpected response' : 'BUILD' };
  if (runtime.mode === 'build' && prompt.endsWith('REVISE"}')) {
    fs.writeFileSync(join(runtime.dir, 'note.txt'), 'Revised');
    return { text: 'Revised' };
  }
  if (runtime.mode === 'build') {
    fs.writeFileSync(join(runtime.dir, 'note.txt'), 'Proposed');
    fs.mkdirSync(join(runtime.dir, 'new-dir'));
    fs.writeFileSync(join(runtime.dir, 'new-dir/created.txt'), 'New file');
    runtime.activity('Edited two files');
    if (prompt.endsWith('TRUNCATED"}')) fs.writeFileSync(join(runtime.dir, 'note.txt'), '');
    if (prompt.endsWith('MISSING"}')) fs.unlinkSync(join(runtime.dir, 'note.txt'));
    if (prompt.endsWith('PARTIAL"}')) return { text: 'Partial', warning: 'A command was denied.' };
  }

  if (prompt.endsWith('WAIT"}'))
    await new Promise((res, rej) => signal.addEventListener('abort', () => rej(Error('stopped'))));
  if (prompt.endsWith('WRITE"}')) return { text: fixture };
  if (prompt.endsWith('FAIL"}')) throw Error('Unavailable');
  if (prompt.endsWith('SUGGEST"}'))
    return { text: 'Suggested task: {"id":"T1","status":"Review","detail":"Check the diff"}' };
  if (prompt.endsWith('keyboard shortcuts?"}')) return { text: 'I can implement the shortcut handler.' };
  if (runtime.persistent) return { text: 'Saved reply', session: 'fixture-123' };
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
  await api('send', { edit: r.messages.at(-2).id, text: 'replacement', note: true });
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

test('complete a partial mention and route only unambiguous follow-ups', async () => {
  const { completion, suggestions } = await import('../core.mjs');
  const trigger = completion('Now @cl more', 7);
  assert.deepEqual(suggestions(trigger), ['@claude']);
  assert.equal(completion('dev@cl', 6), null);
  assert.deepEqual(suggestions(completion('#te', 3), ['test.js', 'main.js']), ['#test.js']);
  room = (await api('new')).id;
  const send = async (text, opts = {}) => (await api('send', { text, ...opts })).targets;
  assert.deepEqual(await send('unaddressed'), []);
  assert.deepEqual(await send('@gemini first'), ['gemini']);
  assert.deepEqual(await send('next'), ['gemini']);
  assert.deepEqual(await send('legacy draft', { note: false }), []);
  assert.deepEqual(await send('@cl'), []);
  assert.deepEqual(await send('@claude', { note: true }), []);
  assert.deepEqual(await send('more'), ['gemini']);
  await assert.rejects(send('changed', { expected: ['chatgpt'] }), /Recipient changed/);
  await send('@all compare');
  assert.deepEqual(await send('next'), []);
  await api('preferences', { continueLast: false });
  await send('@claude');
  assert.deepEqual(await send('strict'), []);
});

test('reuse sessions only with matching context and include missed messages', async () => {
  room = (await api('new')).id;
  await api('preferences', { persistent: true });
  await api('send', { text: '@chatgpt first-question' });
  await api('send', { text: '@gemini missed-turn' });
  await api('send', { text: '@chatgpt back' });
  assert.equal(calls.at(-1).runtime.resume, 'fixture-123');
  assert.match(calls.at(-1).prompt, /missed-turn/);
  assert.doesNotMatch(calls.at(-1).prompt, /first-question/);
  await api('send', { text: 'FAIL' });
  await api('send', { text: 'retry' });
  assert.equal(calls.at(-1).runtime.resume, undefined);
  assert.match(calls.at(-1).prompt, /first-question/);
  await api('send', { text: 'blind', blind: true });
  assert.equal(calls.at(-1).runtime.resume, undefined);
  assert.doesNotMatch(calls.at(-1).prompt, /first-question/);
  await api('send', { text: 'different model', once: { models: { chatgpt: 'another' } } });
  assert.equal(calls.at(-1).runtime.resume, undefined);
});

test('manual and automatic compression preserve pins and original history', async () => {
  room = (await api('new')).id;
  for (const s of ['important', 'old detail', 'recent1', 'recent2', 'recent3'])
    await api('send', { text: s });
  const history = (await api('chat')).messages;
  await api('pin', { id: history[0].id });
  const draft = await api('summary');
  await api('summary', { ...draft, text: 'short summary' });
  const preview = async () => (await api('context', { text: '@claude' })).prompt;
  for (const text of ['important', 'short summary', 'recent3']) assert.ok((await preview()).includes(text));
  assert.doesNotMatch(await preview(), /old detail/);
  await api('summary', { clear: true });
  assert.match(await preview(), /old detail/);
  await api('preferences', { budget: 8000 });
  await api('send', { text: 'L'.repeat(30000), note: true });
  const ctx = await preview();
  assert.match(ctx, /Automatic excerpts/);
  await api('send', { text: '@claude' });
  assert.equal(calls.at(-1).prompt, ctx);
  assert.equal((await api('chat')).messages.length, 8);
});

test('independent opinions, approved decisions, branches and parent notes', async () => {
  room = (await api('new')).id;
  await api('send', { text: 'before-question' });
  await api('send', { text: '@chatgpt original' });
  const question = (await api('chat')).messages.at(-2);
  await api('send', { text: 'later-opinion' });
  await api('send', { text: '@claude original', independent: question.id });
  assert.match(calls.at(-1).prompt, /before-question/);
  assert.doesNotMatch(calls.at(-1).prompt, /later-opinion|From chatgpt/);
  await api('decision', { text: 'settled-choice' });
  await api('memory', { text: 'approved preference' });
  const branch = (await api('branch', { id: question.id })).id;
  const ctx = (await api('context', { room: branch, text: '@gemini' })).prompt;
  assert.match(ctx, /settled-choice/);
  assert.match(ctx, /approved preference/);
  assert.doesNotMatch(ctx, /later-opinion/);
  const n = calls.length;
  await api('return', { room: branch, text: '@all branch result' });
  assert.equal(calls.length, n);
  assert.match((await api('chat')).messages.at(-1).text, /branch result/);
});

test('build changes require approval and preserve later user edits on apply and undo', async () => {
  const p = await api('project', { project: { title: 'Workspace', root, write: true } });
  room = (await api('new', { project: p.id })).id;
  const file = join(root, 'note.txt'),
    created = join(root, 'new-dir/created.txt');
  const text = '@claude check #note.txt';
  await assert.rejects(api('send', { text, access: 'build' }), /Confirm/);
  await api('send', { text, access: 'plan', nativeConfirmed: true });
  assert.doesNotMatch(calls.at(-1).prompt, /files.write/);
  assert.match(calls.at(-1).prompt, /New version/);
  await api('send', { text, access: 'build', nativeConfirmed: true, delegation: true });
  assert.equal(calls.at(-1).runtime.delegation, true);
  assert.doesNotMatch(calls.at(-1).prompt, /files.write/);
  assert.equal(fs.existsSync(calls.at(-1).runtime.dir), false);
  const { id, activity } = (await api('chat')).messages.at(-1);
  assert.ok(activity.includes('Edited two files'));
  assert.equal(fs.existsSync(created), false);
  assert.equal(fs.readFileSync(file, 'utf8'), 'New version');
  assert.match((await api('patch', { id })).diff, /Proposed/);
  const change = (reverse = false) => api('patch', { id, confirm: true, reverse });
  fs.writeFileSync(file, 'edited');
  await assert.rejects(change(), /changed/);
  assert.equal(fs.existsSync(created), false);
  fs.writeFileSync(file, 'New version');
  await change();
  assert.equal(fs.readFileSync(file, 'utf8'), 'Proposed');
  assert.equal(fs.readFileSync(created, 'utf8'), 'New file');
  fs.writeFileSync(created, 'keep');
  await assert.rejects(change(true), /changed/);
  fs.writeFileSync(created, 'New file');
  await change(true);
  assert.equal(fs.existsSync(created), false);
  assert.equal(fs.readFileSync(file, 'utf8'), 'New version');
});

test('MCP requests are filtered by project, participant and mode', () => {
  const project = { write: true, connections: ['id'], mcpParticipants: ['claude'] };
  const c = [{ name: 'demo', id: 'id', tools: [{ name: 'test' }] }];
  assert.equal(catalog(project, c, 'discuss', 'claude').length, 1);
  assert.equal(catalog(project, c, 'discuss', 'chatgpt').length, 0);
  assert.equal(catalog(project, c, 'plan', 'claude').length, 0);
});

test('Git review and # references exclude ignored, sensitive and symlinked files', async () => {
  const { execFileSync } = await import('node:child_process');
  const { indexFiles, gitReview, referenced } = await import('../workspace.mjs');
  const dir = join(tmp, 'repo');
  fs.mkdirSync(dir);
  const git = (...args) =>
    execFileSync('git', ['-C', dir, ...args], {
      env: { PATH: process.env.PATH, HOME: tmp, TMPDIR: tmp, GIT_CONFIG_NOSYSTEM: '1' },
    });
  git('init', '-q');
  fs.writeFileSync(join(dir, '.gitignore'), 'untracked.txt\n');
  fs.writeFileSync(join(dir, 'app.js'), 'old');
  fs.writeFileSync(join(dir, 'secret.txt'), 'private');
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Initial');
  fs.writeFileSync(join(dir, 'app.js'), 'changed');
  fs.writeFileSync(join(dir, 'secret.txt'), 'never-share');
  fs.writeFileSync(join(dir, 'untracked.txt'), 'ignored');
  fs.symlinkSync(root, join(dir, 'link'));
  assert.deepEqual(indexFiles(dir), ['app.js']);
  assert.throws(() => referenced({ root: dir }, '#untracked.txt'), /No accessible/);
  assert.match(gitReview({ root: dir }).text, /changed/);
  assert.doesNotMatch(gitReview({ root: dir }).text, /never-share/);
});

test(
  'macOS checks run on proposed files, isolate packages and restrict network access',
  {
    skip:
      process.platform !== 'darwin'
        ? 'Requires macOS'
        : process.env.MEETUP_TEST_PORT
          ? 'macOS denies nested sandbox-exec. Run this check in the host suite.'
          : false,
  },
  async () => {
    const dir = join(tmp, 'checks');
    const dep = join(dir, 'node_modules', 'example', 'index.js');
    fs.mkdirSync(join(dir, 'node_modules', 'example'), { recursive: true });
    fs.writeFileSync(dep, "module.exports='isolated'");
    fs.writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ scripts: { test: 'node verify.js', build: 'node -e "process.exit(7)"' } }),
    );
    fs.writeFileSync(join(dir, 'note.txt'), 'Before');
    fs.writeFileSync(
      join(dir, 'verify.js'),
      `
 const fs=require('node:fs'),assert=require('node:assert/strict'),net=require('node:net');
 assert.equal(require('example'),'isolated');
 fs.writeFileSync(require.resolve('example'),'modified');
 assert.equal(fs.readFileSync('note.txt','utf8'),'Proposed');
 const server=net.createServer(c=>c.end('ready'));
 const port=Number(process.env.MEETUP_TEST_PORT);
 server.listen(port,'127.0.0.1',()=>{
 net.connect(port,'127.0.0.1').on('data',data=>assert.equal(data.toString(),'ready')).on('close',()=>server.close());
 });
 net.connect(4317,'127.0.0.1').on('connect',()=>assert.fail('unexpected access')).on('error',e=>assert.equal(e.code,'EPERM'));
 `,
    );
    const p = await api('project', { project: { title: 'Check fixtures', root: dir, write: true } });
    room = (await api('new', { project: p.id })).id;
    await api('send', { text: '@gemini propose', access: 'build', nativeConfirmed: true });
    const id = (await api('chat')).messages.at(-1).id;
    const result = await api('check', { id, command: 'verify' });
    assert.equal(result.runs[0].ok, true, result.text);
    assert.equal(result.runs[1].ok, false);
    assert.equal(result.runs[1].exitCode, 7);
    assert.equal(result.ok, false);
    const messages = (await api('chat')).messages;
    assert.equal(messages.at(-1).check.proposal, id);
    assert.equal(messages.at(-1).check.author, 'gemini');
    assert.equal(messages.at(-2).patch.check.ok, false);
    const ctx = await api('context', { text: '@gemini explain', review: id, blind: true });
    assert.match(ctx.prompt, /checks.txt/);
    assert.match(ctx.prompt, /review.diff/);
    assert.match(ctx.prompt, /exit 7/);
    assert.match(ctx.prompt, /Proposed/);
    assert.equal(fs.readFileSync(dep, 'utf8'), "module.exports='isolated'");
    assert.equal(fs.readFileSync(join(dir, 'note.txt'), 'utf8'), 'Before');
    await assert.rejects(api('check', { id, command: 'anything' }), /Unsupported/);
  },
);

test('board spans project chats, rejects stale edits and keeps suggestions pending', async () => {
  const project = await api('project', { project: { title: 'Board' } });
  const another = (await api('new', { project: project.id })).id;
  room = (await api('new', { project: project.id })).id;
  const create = (task) => api('task', { project: project.id, task });
  const initial = await create({ title: 'Check workspace', owner: 'claude', status: 'Ready' });
  await assert.rejects(create({ ...initial, owner: 'invalid' }), /owner/);
  await api('send', { text: '@claude SUGGEST' });
  const m = (await api('chat')).messages.at(-1);
  assert.equal(m.taskSuggestion.id, 'T1');
  assert.equal(m.taskSuggestion.status, 'Review');
  const read = async () => (await api('state')).projects.find((p) => p.id === project.id).tasks;
  assert.deepEqual(await read(), [initial]);
  await create({ ...initial, ...m.taskSuggestion });
  await assert.rejects(create({ ...initial, status: 'Done' }), /Task changed/);
  await api('project', { project: { ...project, title: 'Renamed', tasks: [] } });
  await shutdown();
  await launch();
  assert.equal((await read())[0].status, 'Review');
  const context = await api('context', { room: another, text: '@gemini', blind: true });
  assert.match(context.prompt, /Check the diff/);
  assert.match(context.prompt, /Check workspace/);
  const unrelated = (await api('new')).id;
  assert.doesNotMatch((await api('context', { room: unrelated, text: '@claude' })).prompt, /Check workspace/);
  await assert.rejects(
    api('task', { room: unrelated, project: project.id, task: initial }),
    /project changed/,
  );
});

test('mode previews describe native capabilities and actual workspace inventory', async () => {
  const dir = join(tmp, 'inventory');
  fs.mkdirSync(dir);
  fs.writeFileSync(join(dir, 'index.js'), 'source');
  fs.writeFileSync(join(dir, 'big.txt'), 'x'.repeat(120001));
  fs.writeFileSync(join(dir, '.env'), 'private');
  const project = await api('project', { project: { title: 'Files', root: dir, write: true } });
  room = (await api('new', { project: project.id })).id;
  assert.deepEqual((await api('inventory')).files, ['index.js']);
  const preview = async (id, access) =>
    (await api('context', { text: '@' + id + ' inspect', access })).prompt;
  assert.doesNotMatch(await preview('claude', 'discuss'), /Workspace inventory/);
  assert.match(await preview('claude', 'plan'), /Plan mode.*No Bash/);
  assert.match(await preview('chatgpt', 'build'), /Build mode.*sandboxed shell/);
  const prompt = await preview('gemini', 'build');
  assert.match(prompt, /Never call run_command/);
  assert.match(prompt, /Workspace inventory.*index.js/);
  assert.doesNotMatch(prompt, /big.txt|\.env/);
  await api('send', { text: '@gemini inspect', access: 'build', nativeConfirmed: true });
  assert.equal(calls.at(-1).prompt, prompt);
});

test('a denied command retries once without wider permissions and preserves partial edits', async () => {
  const { run, bins, toolActivity } = await import('../providers.mjs');
  const dir = join(tmp, 'denial');
  fs.mkdirSync(dir);
  const script = join(tmp, 'client.cjs');
  fs.writeFileSync(
    script,
    `#!/usr/bin/env node
 const fs=require('node:fs');
 const input=fs.readFileSync(0,'utf8');
 if(!process.argv.some(s=>s.includes('"deny":["run_command"]')))process.exit(4);
 fs.appendFileSync('calls','x');
 if(input.includes('A shell command was denied')&&!input.includes('repeat-denial')){
 console.log(JSON.stringify({event:'result',result:{response:'recovered'}}));
 }else{
 console.error('a tool required the "command" permission and was auto-denied');
 process.exitCode=1;
 }`,
    { mode: 0o700 },
  );
  const original = bins.gemini;
  const activity = [];
  const send = (prompt, changed) =>
    run('gemini', prompt, defaults, [], new AbortController().signal, () => {}, {
      mode: 'build',
      dir,
      hasChanges: () => changed,
      activity: (s) => activity.push(s),
    });
  try {
    bins.gemini = script;
    const recovered = await send('inspect', false);
    assert.equal(recovered.text, 'recovered');
    assert.match(recovered.warning, /Retried/);
    assert.equal(activity.filter((s) => s.includes('Retrying')).length, 1);
    const partial = await send('partial', true);
    assert.match(partial.warning, /incomplete proposal/);
    await assert.rejects(send('repeat-denial', false), /denied a tool/);
    assert.equal(fs.readFileSync(join(dir, 'calls'), 'utf8'), 'xxxxx');
    assert.deepEqual(
      toolActivity(
        {
          type: 'assistant',
          message: {
            content: [{ type: 'tool_use', name: 'Read', input: { file_path: join(dir, 'index.js') } }],
          },
        },
        dir,
      ),
      ['Read index.js'],
    );
  } finally {
    bins.gemini = original;
  }
});

test('Auto separates questions, inspection and explicit edits without using quoted instructions', () => {
  const project = { root, write: true, permission: 'trusted' };
  for (const [access, examples] of Object.entries({
    discuss: [
      '@all What do you think about this idea?',
      '@claude',
      '@gemini Can we auto switch?',
      '@claude How would you implement it?',
      '@gemini `fix it`',
      '@gemini "Implement this"',
      '@claude\n> Build this',
      '@claude Do not implement yet.',
      '@all Write a plan for the patch',
      '@claude Update me on progress',
      '@claude Build a case for this',
      '@gemini Go ahead',
    ],
    plan: [
      '@claude Check the existing implementation',
      "@gemini Find out why this isn't working",
      '@all Review what Claude implemented',
      '@claude Inspect this and suggest a fix',
      '@claude The build is failing',
      '@claude Build failed again',
    ],
    build: [
      '@chatgpt Implement the fix',
      '@claude Please add a test.',
      'Go ahead, build.',
      'Fix it',
      '@gemini Create `src/controls.tsx`',
    ],
  }))
    for (const text of examples) {
      const choice = workspaceMode({ text, access: 'auto' }, [], project, ['claude']);
      assert.equal(choice.access, access, text);
      assert.equal(choice.autoApply, access === 'build', text);
    }
  for (const text of [
    'Fix this and deploy',
    'Update this, do not make changes',
    'Delete the folder',
    'Implement only if safe',
    'Fix this?',
    'Update Notion',
    'Push to GitHub',
  ]) {
    for (const access of ['auto', 'build'])
      assert.equal(workspaceMode({ text, access }, [], project, ['claude']).autoApply, false, text);
  }
});

test('Go ahead stays read only after explanations, quotes, ambiguous options and scope changes', () => {
  const project = { root, write: true, permission: 'trusted', workspaceKey: 'original' };
  const previous = {
    by: 'user',
    id: '1',
    text: 'Can we add shortcuts?',
    targets: ['claude'],
    workspaceKey: 'original',
  };
  const follow = (text, prior = previous) =>
    workspaceMode(
      { text: 'Go ahead', access: 'auto' },
      [prior, { by: 'claude', text, status: 'done', parent: '1' }],
      project,
      ['claude'],
    );
  for (const reply of [
    'I can explain how to implement this.',
    'I can write a plan.',
    'I can implement this or review it.',
    '> I can implement this.',
    'I can add shortcuts. Should we discuss the risks first?',
  ])
    assert.equal(follow(reply).autoApply, false, reply);
  for (const extra of [
    { note: true },
    { workspaceKey: 'old' },
    { targets: ['claude', 'gemini'] },
    { text: 'What do you think?' },
    { text: 'Do not implement this.' },
  ])
    assert.equal(follow('I can implement it.', { ...previous, ...extra }).autoApply, false);
  assert.equal(
    workspaceMode({ text: '@claude Edit the shortcut. @gemini review it.', access: 'auto' }, [], project, [
      'claude',
      'gemini',
    ]).autoApply,
    false,
  );
});

async function workspaceFixture(permission) {
  const root = fs.mkdtempSync(join(tmp, 'auto-'));
  const file = join(root, 'note.txt');
  fs.writeFileSync(file, 'Original');
  const project = await api('project', { project: { title: 'Demo', root, permission }, confirmFolder: root });
  room = (await api('new', { project: project.id })).id;
  const send = (text, more = {}) =>
    api('send', { text, access: 'auto', workspaceKey: project.workspaceKey, ...more });
  return { project, file, send };
}

test('Auto requires current human approval and an unambiguous implementation proposal in this project', async () => {
  const { file, send } = await workspaceFixture('trusted');
  await send('@claude Can we add keyboard shortcuts?');
  assert.equal(calls.at(-1).runtime.mode, 'discuss');
  for (const extra of [{ blind: true }, { quote: 'other' }]) {
    assert.equal((await api('context', { text: 'Go ahead', access: 'auto', ...extra })).access, 'discuss');
  }
  const preview = await api('context', { text: 'Go ahead', access: 'auto' });
  assert.equal(preview.access, 'build');
  assert.match(preview.prompt, /checkpoint and try to apply/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'Original');
  await assert.rejects(
    send('Go ahead', { preview: { access: 'plan', autoApply: false } }),
    /Conversation or access changed/,
  );
  const result = await send('Go ahead');
  assert.deepEqual(result.targets, ['claude']);
  assert.equal(result.autoApply, true);
  assert.equal(calls.at(-1).prompt, preview.prompt);
  assert.equal(fs.readFileSync(file, 'utf8'), 'Proposed');
  const messages = (await api('chat')).messages;
  const m = messages.at(-1);
  assert.equal(m.patch.state, 'applied');
  assert(m.activity.some((x) => x.includes('checkpoint')));
  await assert.rejects(send('Different', { edit: m.parent }), /unexecuted/);
  const { prompt } = await api('context', { text: '@gemini Review this', access: 'auto' });
  assert.match(prompt, /"projectChanges":"applied"/);
  await shutdown();
  await launch();
  assert.equal((await api('patch', { id: m.id })).reverse, true);
  await api('patch', { id: m.id, confirm: true, reverse: true });
  assert.equal(fs.readFileSync(file, 'utf8'), 'Original');
  assert.equal((await send('Go ahead')).access, 'discuss');
});

test('Auto respects permissions, manual overrides, stale settings, independent opinions and silent notes', async () => {
  const { project, file, send } = await workspaceFixture('read');
  const text = '@chatgpt Fix this';
  assert.equal((await send(text)).access, 'plan');
  assert.equal((await send(text, { access: 'discuss' })).access, 'discuss');
  await assert.rejects(send(text, { access: 'build' }), /Enable reviewed/);
  await assert.rejects(api('project', { project: { ...project, permission: 'trusted' } }), /Confirm access/);
  const p = await api('project', {
    project: { ...project, permission: 'review' },
    confirmFolder: project.root,
  });
  await assert.rejects(send(text), /access changed/);
  const key = { workspaceKey: p.workspaceKey };
  await send(text, key);
  const m = (await api('chat')).messages.at(-1);
  assert.equal(m.patch.state, 'pending');
  assert.equal(fs.readFileSync(file, 'utf8'), 'Original');
  const next = await api('project', { project: { ...p, permission: 'trusted' }, confirmFolder: p.root });
  assert.equal((await api('patch', { id: m.id })).reverse, false);
  assert.equal(
    (await send(text, { workspaceKey: next.workspaceKey, independent: m.parent })).access,
    'discuss',
  );
  assert.deepEqual((await send(text, { workspaceKey: next.workspaceKey, note: true })).targets, []);
  assert.equal(fs.readFileSync(file, 'utf8'), 'Original');
  await assert.rejects(
    api('project', { project: { ...next, root }, confirmFolder: next.root }),
    /Confirm access/,
  );
});

test('parallel proposals stay separate and only a reviewed selection can change the checkout', async () => {
  const { send, file } = await workspaceFixture('trusted');
  const sent = await send('@all Edit the example', { mode: 'parallel' });
  assert.equal(sent.autoApply, false);
  const chat = await idle();
  const replies = chat.messages.slice(1);
  assert.equal(replies.length, 3);
  assert.equal(chat.draftId, undefined);
  assert.equal(fs.readFileSync(file, 'utf8'), 'Original');
  for (const m of replies) {
    assert.equal(m.patch.state, 'pending');
    assert.match((await api('patch', { id: m.id })).diff, /Proposed/);
  }
  const apply = (id, reverse = false) => api('patch', { id, confirm: true, reverse });
  await apply(replies[0].id);
  await assert.rejects(apply(replies[1].id), /changed since the checkpoint/);
  fs.writeFileSync(file, 'Later edits');
  await assert.rejects(apply(replies[0].id, true), /changed/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'Later edits');
});

test('trusted projects retain suspicious or partial changes for review and discard failed turns', async () => {
  for (const suffix of ['TRUNCATED', 'PARTIAL', 'MISSING', 'FAIL']) {
    const { send, file } = await workspaceFixture('trusted');
    await send('@claude Fix this ' + suffix);
    const m = (await api('chat')).messages.at(-1);
    if (suffix === 'FAIL') assert.equal(m.patch, undefined);
    else {
      assert.equal(m.patch.state, 'pending');
      assert.ok(m.warning);
    }
    assert.equal(fs.readFileSync(file, 'utf8'), 'Original');
  }
});

test('composer restores the selected mode after a draft and respects workspace permissions', () => {
  const project = { root, write: true };
  for (const mode of ['auto', 'plan', 'discuss', 'build']) {
    assert.equal(composerMode('discuss', mode, project), 'discuss');
    assert.equal(composerMode('', mode, project), mode);
  }
  assert.equal(composerMode('', null, project), 'auto');
  assert.equal(composerMode('', 'build', { root, write: false }), 'auto');
  assert.equal(composerMode('', 'build', undefined), 'auto');
});

test('Auto considers context, the addressed speaker and full-message restrictions', () => {
  const project = { root, write: true, permission: 'trusted', workspaceKey: 'test' };
  const choose = (text, history = [], target = 'chatgpt') =>
    workspaceMode({ text, access: 'auto' }, history, project, [target]);
  assert.equal(
    choose('The prototype is ready. Inspect the current implementation and report any blockers.').access,
    'plan',
  );
  assert.equal(choose('Something looks off, could you check the router?').access, 'plan');
  assert.equal(choose('Done. Fix this and add a test.').access, 'build');
  assert.equal(choose('Done. Fix this. Do not implement yet.').access, 'discuss');
  assert.equal(choose('Review this. "Fix everything."').access, 'plan');
  assert.equal(choose('Go ahead, build and deploy.').autoApply, false);
  const human = { by: 'user', id: 'u', workspaceKey: 'test', targets: ['chatgpt'] };
  const reply = { by: 'chatgpt', parent: 'u', status: 'done' };
  const direct = [
    { ...human, text: 'Can we add a shortcut?' },
    { ...reply, text: 'I can implement the shortcut.\nSuggested task: T1' },
  ];
  assert.equal(choose('Go ahead', direct, 'claude').access, 'discuss');
  assert.equal(choose('Sounds good, go ahead', direct).access, 'build');
  assert.equal(
    choose('What about the other two files?', [
      { ...human, access: 'plan', text: 'Inspect the router' },
      { ...reply, text: 'Reviewed.' },
    ]).access,
    'plan',
  );
  const group = [
    { ...human, id: 'q', targets: [], text: 'Should we build together or sequentially?' },
    { ...human, text: '@all', targets: ['chatgpt', 'gemini', 'claude'] },
    { ...reply, text: '**My recommendation is to start with @chatgpt in Build mode for step 1.**' },
    { ...reply, by: 'gemini', text: 'Sequentially.' },
    { ...reply, by: 'claude', text: 'Sequentially.' },
  ];
  assert.deepEqual(choose('@chatgpt you start.', group), {
    access: 'build',
    automatic: true,
    autoApply: false,
  });
  assert.equal(choose('@gemini you start.', group, 'gemini').access, 'discuss');
});

test('profiles separate existing records, prompts, rooms and permissions across restarts', async () => {
  const original = await api('state');
  const { id } = await api('create-profile', { name: 'Another local user' });
  const other = (action, body = {}) => api(action, body, { 'X-Meetup-Profile': id });
  const fresh = await other('state');
  assert.deepEqual(fresh.settings, { ...defaults, name: 'Another local user' });
  assert.deepEqual(fresh.projects, []);
  assert.deepEqual(fresh.connections, []);
  assert.equal(fresh.rooms.length, 1);
  const second = fresh.rooms[0].id;
  await assert.rejects(other('chat', { room }), /Chat not found/);
  await assert.rejects(api('chat', { room: second }), /Chat not found/);
  await assert.rejects(api('state', {}, { 'X-Meetup-Profile': 'missing' }), /Unknown profile/);
  await assert.rejects(api('create-profile', { name: 'another LOCAL user' }), /different profile/);
  const project = await other('project', { project: { title: 'Separate board' } });
  await assert.rejects(api('new', { project: project.id }), /Project not found/);
  await other('settings', {
    settings: { name: 'Renamed user', memory: 'unique-profile-memory', rules: 'unique-profile-rule' },
  });
  await other('send', { room: second, text: 'unique-profile-note', note: true });
  assert.deepEqual(await api('search', { q: 'unique-profile-note' }), []);
  await shutdown();
  await launch();
  const restored = await other('state');
  assert.equal(restored.projects[0].id, project.id);
  assert.equal(restored.settings.name, 'Renamed user');
  assert.deepEqual(await other('search', { q: 'unique-profile-note' }), [second]);
  const { prompt } = await other('context', { room: second, text: '@claude hello' });
  assert.match(prompt, /unique-profile-memory/);
  assert.match(prompt, /unique-profile-rule/);
  assert.doesNotMatch((await api('context', { text: '@claude hello' })).prompt, /unique-profile-/);
  assert.deepEqual((await api('state')).settings, original.settings);
  assert.deepEqual(await api('profiles'), [
    { id: 'default', name: original.settings.name || 'You' },
    { id, name: 'Renamed user' },
  ]);
});

test('a manual Build remains authoritative on a trusted project after contextual instructions', async () => {
  const { file, send } = await workspaceFixture('trusted');
  const start = calls.length;
  const result = await send('Done. Fix this along with the rest of the implementation.', {
    access: 'build',
    expected: [],
  });
  assert.deepEqual(result.targets, []);
  await send('@claude Done. Fix this along with the rest of the implementation.', { access: 'build' });
  assert.equal(calls.length, start + 1);
  assert.equal(fs.readFileSync(file, 'utf8'), 'Proposed');
  const latest = await send('@gemini your turn');
  assert.equal(latest.access, 'plan');
  assert.match(calls.at(-1).prompt, /Latest change by claude/);
  assert.equal(calls.at(-1).snapshot, 'Proposed');
});

test('ambiguous Auto uses the addressed participant, with no tools or automatic write authority', async () => {
  const { file, send } = await workspaceFixture('trusted');
  await send('@claude Please check the note');
  const start = calls.length;
  const text = 'Could you tackle the remaining work for me?';
  const preview = await api('context', { access: 'auto', text });
  assert.match(preview.routing, /Please check the note/);
  assert.equal(calls.length, start);
  await send(text);
  const turn = calls.slice(start);
  assert.deepEqual(
    turn.map((c) => c.id),
    ['claude', 'claude'],
  );
  assert.equal(turn[0].runtime.routing, true);
  assert.equal(turn[0].runtime.dir, undefined);
  assert.equal(turn[1].runtime.mode, 'build');
  assert.equal(fs.readFileSync(file, 'utf8'), 'Original');
  assert.equal((await api('chat')).messages.at(-1).patch.state, 'pending');
  await send('UNCLEAR', { blind: true });
  assert.equal(calls.at(-1).runtime.mode, 'plan');
  assert.doesNotMatch(calls.at(-2).prompt, /Please check the note/);
});

test('conditional requirements can produce drafts and new draft files are addressable', async () => {
  const { send, file } = await workspaceFixture('trusted');
  await send('@claude Add a fallback if the configuration is empty');
  assert.equal(calls.at(-1).runtime.mode, 'build');
  assert.equal(fs.readFileSync(file, 'utf8'), 'Original');
  const path = 'new-dir/created.txt';
  assert.ok((await api('inventory')).files.includes(path));
  assert.ok((await api('paths')).includes(path));
  assert.ok(!(await api('paths', { blind: true })).includes(path));
  const text = '@gemini Review #' + path;
  await assert.rejects(api('context', { text, blind: true, access: 'auto' }), /No accessible match/);
  await send(text);
  const { messages } = await api('chat');
  assert.equal(messages.at(-2).files[0].text, 'New file');
});

test('shared draft survives handoff and restart, can be revised, applied once and undone', async () => {
  const { send, file } = await workspaceFixture('review');
  await send('@claude Add the handler');
  const draft = (await api('chat')).draftId;
  assert.ok(draft);
  await shutdown();
  await launch();
  await send('@gemini your turn');
  assert.equal(calls.at(-1).snapshot, 'Proposed');
  assert.match(calls.at(-1).prompt, /current pending draft/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'Original');
  await send('@chatgpt Fix the example REVISE');
  const { messages, draftId } = await api('chat');
  assert.notEqual(draft, draftId);
  assert.equal(messages.at(-1).patch.previous, draft);
  assert.equal(messages.find((m) => m.id === draft).patch.state, 'superseded');
  await assert.rejects(api('patch', { id: draft, confirm: true, reverse: false }), /no longer active/);
  const change = (reverse) => api('patch', { id: draftId, confirm: true, reverse });
  await change(false);
  assert.equal(fs.readFileSync(file, 'utf8'), 'Revised');
  assert.equal(fs.readFileSync(join(file, '../new-dir/created.txt'), 'utf8'), 'New file');
  assert.equal((await api('chat')).draftId, undefined);
  await change(true);
  assert.equal(fs.readFileSync(file, 'utf8'), 'Original');
});

test('team workflow has one writer and two independent reviewers of the actual draft', async () => {
  const { file, send } = await workspaceFixture('review');
  const pos = calls.length;
  await send('@claude @gemini @chatgpt Implement this fix', { mode: 'team' });
  const [builder, a, b] = calls.slice(pos);
  assert.equal(builder.runtime.mode, 'build');
  assert.match(builder.prompt, /only implementer/);
  for (const reviewer of [a, b]) {
    assert.equal(reviewer.runtime.mode, 'plan');
    assert.equal(reviewer.snapshot, 'Proposed');
    assert.match(reviewer.prompt, /independent reviewer/);
    assert.match(reviewer.prompt, /From claude/);
    assert.doesNotMatch(reviewer.prompt, /From gemini|From chatgpt/);
  }
  assert.equal(fs.readFileSync(file, 'utf8'), 'Original');
  const { draftId } = await api('chat');
  fs.writeFileSync(file, 'Outside edit');
  const before = calls.length;
  await send('@gemini review the changes');
  assert.equal(calls.length, before);
  assert.match((await api('chat')).messages.at(-1).error, /changed since/);
  await api('draft', { id: '' });
  await send('@gemini review the changes');
  assert.equal(calls.at(-1).snapshot, 'Outside edit');
  await api('archivePatch', { id: draftId });
  assert.match((await api('patch', { id: draftId })).diff, /Proposed/);
  await assert.rejects(api('draft', { id: draftId }), /pending/);
});

test(
  'automatic verification runs before team review and is tied to the saved checkpoint',
  { skip: process.platform !== 'darwin' || !!process.env.MEETUP_TEST_PORT },
  async () => {
    const { send, project, file } = await workspaceFixture('trusted');
    fs.writeFileSync(
      join(project.root, 'package.json'),
      JSON.stringify({ scripts: { test: 'node --test', build: 'node --check sample.js' } }),
    );
    fs.writeFileSync(join(project.root, 'sample.js'), 'console.log(1)');
    await api('project', { project: { ...project, autoCheck: true } });
    await send('@claude @chatgpt Implement the example and review it', { mode: 'team' });
    let chat;
    for (let i = 0; i < 200; i++) {
      chat = await api('chat');
      if (!chat.busy) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(chat.busy, false);
    const [, builder, reviewer, report] = chat.messages;
    assert.equal(builder.patch.state, 'applied');
    assert.equal(report.check.ok, true);
    assert.equal(report.check.proposal, builder.id);
    assert.equal(reviewer.role, 'reviewer');
    assert.match(calls.at(-1).prompt, /Passed: npm test/);
    fs.writeFileSync(file, 'later change');
    await assert.rejects(api('check', { id: builder.id, command: 'verify' }), /changed since apply/);
  },
);

test('local updater requires the installed project, explicit confirmation and the original profile', async () => {
  await assert.rejects(api('deployLocal', { confirm: true }), /original profile/);
  await assert.rejects(
    api('deployPreview', {}, { 'X-Meetup-Profile': 'default' }),
    /installed Trusted project/,
  );
});
test('Auto recognises scoped edits while protecting read-only and hypothetical requests', () => {
  const project = { root, permission: 'trusted', write: true };
  const choose = (text) => workspaceMode({ text, access: 'auto' }, [], project, ['claude']);
  for (const text of [
    "Fix the rounding bug. Don't change the layout.",
    'Check the calculation and fix any errors.',
    'Inspect the form, then fix the spacing without touching the styles.',
    'Fix the rounding bug. Do not change anything else.',
    'Review and implement the suggested changes.',
    'Add the dark theme without changing the formulas.',
    "Don't change the layout, just fix the math.",
    'Why does the build fail? Fix it.',
  ])
    assert.deepEqual(choose(text), { access: 'build', automatic: true, autoApply: false }, text);
  for (const text of [
    'Fix the bug. Do not implement yet.',
    'Review only. Check and fix the issue.',
    'Check whether we should review and implement this.',
    'Explain how to inspect and fix this.',
    'Do not fix this. Just review.',
    'Can we check and fix this?',
    'Fix the bug without editing any files.',
    'Review this. "Check and fix the code."',
    'Fix the bug. Do not change anything.',
    "Don't change the layout or fix the math.",
  ])
    assert.notEqual(choose(text).access, 'build', text);
});

async function idle(id = room) {
  for (let i = 0; i < 300; i++) {
    const chat = await api('chat', { room: id });
    if (!chat.busy) return chat;
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  assert.fail('Turn never finished');
}

test('one writer per folder across rooms and profiles, released on cancellation', async () => {
  const { project, send, file } = await workspaceFixture('trusted');
  const other = (await api('new', { project: project.id })).id;
  const id = (await api('create-profile', { name: 'Shared checkout' })).id;
  const member = (action, b) => api(action, b, { 'X-Meetup-Profile': id });
  const clone = await member('project', {
    project: { title: 'Same files', root: project.root, permission: 'trusted' },
    confirmFolder: project.root,
  });
  const duplicate = (await member('new', { project: clone.id })).id;
  await send('@claude Fix WAIT');
  try {
    await assert.rejects(send('@gemini Implement the edit', { room: other }), /another build/i);
    await assert.rejects(
      member('send', {
        room: duplicate,
        workspaceKey: clone.workspaceKey,
        text: '@chatgpt Fix this',
        access: 'auto',
      }),
      /another build/i,
    );
    assert.equal((await api('chat', { room: other })).messages.length, 0);
    await send('@gemini Check the example', { room: other });
    assert.equal(calls.at(-1).runtime.mode, 'plan');
  } finally {
    await api('stop');
    await idle();
  }
  assert.equal(fs.readFileSync(file, 'utf8'), 'Original');
  await send('@gemini Implement the edit', { room: other });
  await idle(other);
  assert.equal(fs.readFileSync(file, 'utf8'), 'Proposed');
});

const hostChecks = { skip: process.platform !== 'darwin' || !!process.env.MEETUP_TEST_PORT };
async function checkedProject(expected, autoRepair = true) {
  const fixture = await workspaceFixture('trusted');
  const { project } = fixture;
  fs.writeFileSync(
    join(project.root, 'package.json'),
    JSON.stringify({ scripts: { test: 'node verify.js', build: 'node --check verify.js' } }),
  );
  fs.writeFileSync(
    join(project.root, 'verify.js'),
    "const value=require('node:fs').readFileSync('note.txt','utf8');console.log('tested '+value);process.exitCode=Number(value!==" +
      JSON.stringify(expected) +
      ')',
  );
  await api('project', { project: { ...project, autoCheck: true, autoRepair } });
  return fixture;
}

test(
  'failed checks trigger one isolated repair and reviewers see the passing snapshot',
  hostChecks,
  async () => {
    const { send, file } = await checkedProject('Repaired');
    const pos = calls.length;
    await send('@claude @gemini Implement this', { mode: 'team' });
    assert.equal(fs.readFileSync(file, 'utf8'), 'Original');
    const chat = await idle();
    const [, builder, reviewer, report] = chat.messages;
    assert.equal(builder.patch.state, 'applied');
    assert.equal(builder.patch.check.ok, true);
    assert.equal(builder.patch.check.attempts, 2);
    assert.match(report.text, /tested Proposed/);
    assert.match(report.text, /tested Repaired/);
    assert.equal(reviewer.snapshot, report.check.snapshot);
    assert.deepEqual(
      calls.slice(pos).map((c) => [c.id, c.snapshot]),
      [
        ['claude', 'Original'],
        ['claude', 'Proposed'],
        ['gemini', 'Repaired'],
      ],
    );
    assert.match(calls[pos + 1].prompt, /tested Proposed/);
    assert.equal(fs.readFileSync(file, 'utf8'), 'Repaired');
    await api('patch', { id: builder.id, reverse: true, confirm: true });
    assert.equal(fs.readFileSync(file, 'utf8'), 'Original');
  },
);

test(
  'a second failure stays pending and cannot bypass verification with a partial check',
  hostChecks,
  async () => {
    const { file, send } = await checkedProject('Neither');
    const pos = calls.length;
    await send('@claude Fix this');
    const chat = await idle();
    assert.equal(calls.length - pos, 2);
    assert.equal(chat.messages.at(-1).check.ok, false);
    const id = chat.messages[1].id;
    assert.equal(chat.draftId, id);
    assert.equal(fs.readFileSync(file, 'utf8'), 'Original');
    const apply = () => api('patch', { id, confirm: true, reverse: false });
    await assert.rejects(apply(), /tests and build/i);
    assert.equal((await api('check', { id, command: 'build' })).ok, true);
    await assert.rejects(apply(), /tests and build/i);
    assert.equal(fs.readFileSync(file, 'utf8'), 'Original');
  },
);

test(
  'outside edits during verification block apply and never replace the team review snapshot',
  hostChecks,
  async () => {
    const { file, send, project } = await checkedProject('Proposed', false);
    await send('@claude @chatgpt Implement a change to #note.txt', { mode: 'team' });
    fs.writeFileSync(join(project.root, 'other.txt'), 'Later');
    const chat = await idle();
    const [, builder, reviewer, report] = chat.messages;
    assert.equal(builder.patch.state, 'pending');
    assert.equal(report.check.ok, true);
    assert.equal(reviewer.snapshot, report.check.snapshot);
    assert.equal(calls.at(-1).snapshot, 'Proposed');
    assert.doesNotMatch(calls.at(-1).prompt, /other\.txt/);
    assert.match(calls.at(-1).prompt, /"name":"note.txt","text":"Proposed"/);
    const apply = () => api('patch', { id: builder.id, confirm: true, reverse: false });
    await assert.rejects(apply(), /changed/i);
    assert.equal(fs.readFileSync(file, 'utf8'), 'Original');
    await api('check', { id: builder.id, command: 'verify' });
    await apply();
    assert.equal(fs.readFileSync(file, 'utf8'), 'Proposed');
  },
);

test('repair cannot turn failure into success by changing the suite', hostChecks, async () => {
  const { send, file, project } = await checkedProject('Neither');
  await send('@claude Fix REWRITE_SUITE');
  const chat = await idle();
  const [, builder, report] = chat.messages;
  assert.equal(builder.patch.state, 'pending');
  assert.match(builder.warning, /verification files/);
  assert.equal(report.check.ok, false);
  assert.equal(report.check.attempts, 1);
  assert.equal(fs.readFileSync(file, 'utf8'), 'Original');
  assert(!builder.patch.files.includes('verify.js'));
  assert.match(fs.readFileSync(join(project.root, 'verify.js'), 'utf8'), /Neither/);
});
test(
  'failed checks with repair disabled leave a reviewable draft and block direct file tools',
  hostChecks,
  async () => {
    const { file, send } = await checkedProject('Neither', false);
    const pos = calls.length;
    await send('@claude Fix the example');
    const chat = await idle();
    assert.equal(calls.length - pos, 1);
    assert.equal(chat.messages.at(-1).check.repairAttempted, false);
    assert.equal((await api('patch', { id: chat.draftId })).needsCheck, true);
    assert.equal(fs.readFileSync(file, 'utf8'), 'Original');
    const { prompt } = await api('context', { text: '@claude hello', access: 'discuss' });
    assert.doesNotMatch(prompt, /"name":"files.write"/);
  },
);
