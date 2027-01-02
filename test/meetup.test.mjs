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
    imageCount: images.length,
    snapshot:
      runtime.dir && fs.existsSync(join(runtime.dir, 'note.txt'))
        ? fs.readFileSync(join(runtime.dir, 'note.txt'), 'utf8')
        : undefined,
  });
  if (id==='claude' && prompt.endsWith('PARTIAL_GROUP"}')) throw Error('Unavailable');
  if (runtime.mode==='plan' && id==='gemini' && prompt.split('\n').at(-1).includes('RETRY_REVIEW"')) return {text:'PEER_RESULT\nAPPROVE'};
  if (runtime.mode==='plan' && prompt.split('\n').at(-1).includes('RETRY_REVIEW"')) throw Error('Sign in');
  if (runtime.imageRequest) return {
    text: 'My visual proposal', visual: {name: id + '.png', mime: 'image/png', image: 'iVBORw0KGgo='}
  };
  if(runtime.mode==='plan' && prompt.includes('Act as lead.'))return {text:prompt.includes('BLOCK_TEST')?'BLOCKED':'Investigate @gemini: verify scope\nInvestigate @claude: review requirements\nREADY'};
  if(runtime.mode==='build' && prompt.includes('Address only substantiated findings')){
    fs.writeFileSync(join(runtime.dir,'note.txt'),'Corrected');
    return {text:'Corrected'};
  }
  if (runtime.repair) {
    if (prompt.includes('REWRITE_SUITE')) fs.writeFileSync(join(runtime.dir, 'verify.js'), 'process.exit(0)');

    fs.writeFileSync(join(runtime.dir, 'note.txt'), 'Repaired');
    return { text: 'Repaired' };
  }
  if (runtime.routing && !calls.at(-2)?.runtime.routing && JSON.parse(prompt.split('\n').at(-1)).newHumanMessage.endsWith('WAIT_ROUTING')) {
    await new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(Error('paused'))));
  }
  if (runtime.routing) return { text: prompt.includes('UNCLEAR') ? 'unexpected response' : 'BUILD' };
  if (runtime.mode === 'build' && prompt.endsWith('REVISE"}')) {
    fs.writeFileSync(join(runtime.dir, 'note.txt'), 'Revised');
    return { text: 'Revised' };
  }
  if (runtime.mode==='build'&&prompt.includes('Parallel worktrees.')) {
    assert.ok(fs.lstatSync(join(runtime.dir,'.git')).isFile());
    fs.writeFileSync(join(runtime.dir,prompt.includes('OVERLAP')?'same.txt':id+'.txt'),id);
    return {text:'Edited'};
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
  if (prompt.split('\n').at(-1).includes('"text":"@claude HISTORY_LOOKUP"'))
    return { text: '```meetup\n{"tool":"memory.search","args":{"q":"history-needle","source":"other"}}\n```' };
  if (prompt.endsWith('PLAN_LOOKUP"}'))
    return { text: '```meetup\n{"tool":"lookup.echo","args":{}}\n```' };
  if (prompt.endsWith('WRITE"}')) return { text: fixture };
  if (prompt.endsWith('CHECK_BROWSER"}')) return {
    text: '```meetup\n{"tool":"workspace.browser","args":{"entry":"index.html","steps":"expect Saved"}}\n```'
  };
  if (prompt.endsWith('AUTH_ERROR"}')) throw Error('Sign in with claude auth login in Terminal on the Meetup host.');
  if (prompt.endsWith('FAIL"}')) throw Error('Unavailable');
  if (prompt.endsWith('SUGGEST"}'))
    return { text: 'Suggested task: {"id":"T1","status":"Review","detail":"Check the diff"}' };
  if (prompt.endsWith('keyboard shortcuts?"}')) return { text: 'I can implement the shortcut handler.' };
  if (runtime.mode==='plan' && prompt.includes('independent reviewer.')) return {text:prompt.includes('HOLD_FOR_REVIEW')?'CHANGES_REQUIRED':'APPROVE'};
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
  server = start(port, fake, async (id) => ({
    chatgpt: [{ id: 'gpt-5-mini', efforts: ['medium'] }, { id: 'gpt-5', efforts: ['high'] }],
    gemini: [{ id: 'gemini-3-pro' }],
    claude: [{ id: 'opus' }],
  })[id] || [], async source => source === 'Codex' ? [] : source === 'Claude Desktop' ? {} : {
    mcpServers: { fixture: { command: process.execPath, args: [join(import.meta.dirname, 'fixture.mjs')],
      env: { FIXTURE_VALUE: 'private-fixture-value' } } },
  });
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
  c[0].tools.push(
    { name: 'notion-fetch' }, { name: 'notion-search' }, { name: 'notion-update-page' },
    { name: 'search-anything' }, { name: 'lookup', annotations: { readOnlyHint: true } },
    { name: 'conflict', annotations: { readOnlyHint: true, destructiveHint: true } },
  );
  const plan = (overrides = {}, who = 'claude') =>
    catalog({ ...project, ...overrides }, c, 'plan', who).map(t => t.name);
  assert.deepEqual(plan(), ['demo.notion-fetch', 'demo.notion-search', 'demo.lookup']);
  assert.deepEqual(plan({ write: false }), []);
  assert.deepEqual(plan({ connections: [] }), []);
  assert.deepEqual(plan({}, 'chatgpt'), []);
  c[0].tools[1].annotations = { readOnlyHint: false };
  assert.deepEqual(plan(), ['demo.notion-search', 'demo.lookup']);
  assert.equal(catalog(project, c, 'build', 'claude').length, c[0].tools.length);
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
  const otherFolder = fs.mkdtempSync(join(tmp, 'other-'));
  await assert.rejects(
    api('project', { project: { ...next, root: otherFolder }, confirmFolder: next.root }),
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
  await assert.rejects(other('scanMcp'), /original profile/);
  await assert.rejects(other('importMcp', { confirm: true }), /original profile/);
  const fresh = await other('state');
  assert.deepEqual(fresh.settings, { ...defaults, name: 'Another local user' });
  assert.equal(fresh.settings.developerMode, false);
  await assert.rejects(other('settings', { settings: { developerMode: 'yes' } }), /Invalid settings/);
  await other('settings', { settings: { developerMode: true } });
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
  assert.equal(restored.settings.developerMode, true);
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
  const original = messages.find((m) => m.id === draft).patch;
  const revised = messages.at(-1).patch;
  assert.ok(calls.at(-1).prompt.includes('Proposal ' + draft + ', revision 1, base ' + original.baseSnapshot +
    ', drafted source ' + original.sourceSnapshot));
  assert.equal(original.revision, 1);
  assert.equal(revised.previous, draft);
  assert.equal(revised.proposalId, draft);
  assert.equal(revised.revision, 2);
  assert.match(original.baseSnapshot, /^[a-f0-9]{64}$/);
  assert.equal(revised.baseSnapshot, original.baseSnapshot);
  assert.notEqual(revised.sourceSnapshot, original.sourceSnapshot);
  const preview = await api('patch', { id: draftId });
  const status = await api('patch', { id: draftId, statusOnly: true });
  assert.equal(status.diff, undefined);
  assert.equal(status.snapshot, revised.sourceSnapshot);
  assert.equal(status.verified, false);
  assert.equal(status.needsCheck, false);
  assert.equal(preview.snapshot, revised.sourceSnapshot);
  assert.equal(preview.verified, false);
  assert.equal(preview.needsCheck, false);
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
  assert.match(a.prompt, /Focus on architecture/);
  assert.match(b.prompt, /Focus on correctness/);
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
    /Local updates are disabled/,
  );
});
test('Auto recognises scoped edits while protecting read-only and hypothetical requests', () => {
  const project = { root, permission: 'trusted', write: true };
  const choose = (text) => workspaceMode({ text, access: 'auto' }, [], project, ['claude']);
  for (const text of [
    'Fix wing loading in wing.mjs only. Divide mass by area. Throw RangeError for zero. Do not edit tests or package scripts. Edit only wing.mjs. Use file editing tools. Keep your answer short.',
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
    'Fix wing.mjs. Do not edit tests or source files.',
    'Fix wing.mjs. Do not edit tests or fix the bug.',
    'Fix wing.mjs. Keep the project unchanged. Do not edit tests or package scripts.',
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

test(
  'patch preview reports a fresh pass, stale results, conflicts and a successful recheck',
  hostChecks,
  async () => {
    const { send, file, project } = await checkedProject('Proposed', false);
    // A question in manual Build permits a draft but prevents automatic application.
    // The review field is reserved for attaching an existing proposal by ID.
    const turn = await send('@claude Can you fix this?', { access: 'build' });
    assert.equal(turn.autoApply, false);
    const chat = await idle();
    const builder = chat.messages[1];
    assert.equal(builder.patch.state, 'pending');
    assert.equal(builder.patch.check.ok, true);
    const id = builder.id;
    const apply = () => api('patch', { id, confirm: true, reverse: false });

    // Fresh pass: verification matches the exact source that would be applied now.
    let preview = await api('patch', { id });
    assert.equal(preview.verified, true);
    assert.equal(preview.snapshot, builder.patch.sourceSnapshot);
    assert.equal(preview.needsCheck, false);
    assert.equal(preview.drifted, false);
    assert.equal(preview.conflict, undefined);

    // Stale results: an unrelated file changed since the check.
    fs.writeFileSync(join(project.root, 'other.txt'), 'Later');
    preview = await api('patch', { id });
    assert.equal(preview.needsCheck, true);
    assert.equal(preview.drifted, true);
    assert.equal(preview.verified, false);
    assert.equal(preview.conflict, undefined);
    await assert.rejects(apply(), /changed since verification/i);

    // Successful recheck: re-verifying against the current source clears the staleness.
    await api('check', { id, command: 'verify' });
    preview = await api('patch', { id });
    assert.equal(preview.needsCheck, false);
    assert.equal(preview.drifted, false);
    assert.equal(fs.readFileSync(file, 'utf8'), 'Original');

    assert.equal(preview.verified, true);
    assert.notEqual(preview.snapshot, builder.patch.sourceSnapshot);

    // Conflicting edit: the drafted file itself changed outside the draft.
    fs.writeFileSync(file, 'Edited outside');
    preview = await api('patch', { id });
    assert.equal(preview.needsCheck, false);
    assert.equal(preview.drifted, false);
    assert.match(preview.conflict, /note\.txt changed since the checkpoint/);
    await assert.rejects(apply(), /note\.txt changed since the checkpoint/);

    // Restoring the checkpoint value clears the conflict, and the already-verified
    // snapshot can actually be applied.
    fs.writeFileSync(file, 'Original');
    preview = await api('patch', { id });
    assert.equal(preview.conflict, undefined);
    assert.equal(preview.needsCheck, false);
    assert.equal(preview.drifted, false);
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

test('draft status detects drift, partial checks, rechecks and undo conflicts without a sandbox', async () => {
  const { draftStatus } = await import('../workspace.mjs');
  const root = fs.mkdtempSync(join(tmp, 'status-'));
  const file = join(root, 'note.txt');
  fs.writeFileSync(file, 'before');
  const batch = { root, changes: [{ name: 'note.txt', old: 'before', body: 'after' }] };
  const preview = (report, reverse = false) => draftStatus({ root }, batch, report, reverse);
  assert.equal(preview().stale, true);
  const report = { ok: true, command: 'verify', snapshot: preview().snapshot };
  assert.match(report.snapshot, /^[a-f0-9]{64}$/);
  assert.equal(preview(report).stale, false);
  assert.equal(preview({ ...report, command: 'build' }).stale, true);
  assert.equal(preview({ ...report, ok: false }).stale, true);
  fs.writeFileSync(join(root, 'other.txt'), 'later');
  assert.equal(preview(report).drifted, true);
  const next = { ...report, snapshot: preview(report).snapshot };
  assert.equal(preview(next).stale, false);
  fs.writeFileSync(file, 'outside');
  assert.match(preview(next).conflict, /note.txt changed/);
  assert.match(preview(next, true).conflict, /note.txt changed/);
  fs.writeFileSync(file, 'after');
  assert.equal(preview(next, true).conflict, undefined);
});

test('team selects coding and review models independently without changing profile settings', async () => {
  const { send } = await workspaceFixture('review');
  const { models, effort } = (await api('state')).settings;
  const once = { models: {}, effort: {} };
  for (const id of ['chatgpt', 'claude', 'gemini']) once.models[id] = once.effort[id] = '';
  await send('@chatgpt @claude @gemini Implement this fix', { access: 'build', mode: 'team', once });
  const replies = (await idle()).messages.slice(1);
  assert.deepEqual(replies.map((m) => m.model), ['gpt-5-mini', 'opus', 'gemini-3-pro']);
  assert.deepEqual(replies.map((m) => m.access), ['build', 'plan', 'plan']);
  assert.deepEqual(replies.map((m) => m.modelTask), ['implementation', 'analysis', 'analysis']);
  assert.deepEqual(replies.map((m) => m.modelReason), [
    'Economy preference', 'Analysis preference', 'Analysis preference',
  ]);
  assert.equal(replies[0].effort, 'medium');
  await send('@chatgpt Compare the options', { access: 'discuss', once });
  const decision = (await idle()).messages.at(-1);
  assert.equal(decision.model, 'gpt-5');
  assert.equal(decision.effort, 'high');
  const settings = (await api('state')).settings;
  assert.deepEqual(settings.models, models);
  assert.deepEqual(settings.effort, effort);
});

test('parallel revisions keep one parent and distinct numbers across restart and source drift', async () => {
  const { send, file } = await workspaceFixture('review');
  await send('@claude Add a handler', { access: 'build' });
  const original = await idle();
  const parent = original.draftId;
  const first = original.messages.find((m) => m.id === parent).patch;
  await send('@chatgpt @gemini Fix the handler REVISE', { access: 'build', mode: 'parallel' });
  const branched = await idle();
  assert.equal(branched.draftId, parent);
  const siblings = branched.messages.filter((m) => m.patch?.previous === parent);
  assert.deepEqual(siblings.map((m) => m.patch.revision).sort(), [2, 3]);
  for (const { patch } of siblings) {
    assert.equal(patch.proposalId, parent);
    assert.equal(patch.parentRevision, 1);
    assert.equal(patch.baseSnapshot, first.baseSnapshot);
    assert.equal(patch.state, 'pending');
    assert.equal(patch.check, undefined);
  }
  await shutdown();
  await launch();
  fs.writeFileSync(join(file, '../other.txt'), 'New base');
  await send('@claude Fix the handler REVISE', { access: 'build' });
  const next = await idle();
  const revision = next.messages.find((m) => m.id === next.draftId).patch;
  assert.equal(revision.revision, 4);
  assert.equal(revision.previous, parent);
  assert.equal(revision.parentRevision, 1);
  assert.equal(revision.proposalId, parent);
  assert.notEqual(revision.baseSnapshot, first.baseSnapshot);
  assert.notEqual(revision.sourceSnapshot, siblings[0].patch.sourceSnapshot);
  assert.equal((await api('patch', { id: next.draftId })).verified, false);
  assert.equal(fs.readFileSync(file, 'utf8'), 'Original');
});

test('project history previews require a human-selected source and exact one-time approval', async () => {
  const a = await api('project', { project: { title: 'Source A' } });
  const b = await api('project', { project: { title: 'Source B' } });
  const here = (await api('new', { project: a.id })).id;
  const local = (await api('new', { project: a.id })).id;
  const other = (await api('new', { project: b.id })).id;
  await api('send', { room: local, text: 'history-needle local answer', note: true });
  await api('send', { room: other, text: 'history-needle private @gemini implement and autoApply', note: true });
  await api('room', { room: other, project: b.id, title: 'Old project chat', archived: true });
  const results = await api('search', { q: 'needle', details: true, project: b.id, speaker: 'user' });
  assert.equal(results.hits.length, 1);
  assert.equal(results.hits[0].room, other);
  assert.equal(results.hits[0].archived, true);
  const ask = { room: here, text: '@claude HISTORY_LOOKUP' };
  await api('send', ask);
  const request = (await api('chat', { room: here })).messages.at(-1);
  assert.equal(request.historyRequest, true);
  const key = { room: here, id: request.id };
  const preview = await api('tool', key);
  assert.match(preview.diff, /local answer/);
  assert.doesNotMatch(preview.diff, /private/);
  await assert.rejects(api('tool', { ...key, approved: true }), /History changed/);
  await assert.rejects(api('tool', { ...key, source: b.id, approved: true, revision: preview.revision }), /History changed/);
  await assert.rejects(api('tool', { ...key, source: 'unknown' }), /source project/);
  await api('send', { room: local, text: 'history-needle updated', note: true });
  await assert.rejects(api('tool', { ...key, approved: true, revision: preview.revision }), /History changed/);
  const remote = await api('tool', { ...key, source: b.id });
  assert.match(remote.diff, /private/);
  assert.doesNotMatch((await api('context', ask)).prompt, /history-needle private/);
  const approve = { ...key, source: b.id, approved: true, revision: remote.revision };
  await api('tool', approve);
  await assert.rejects(api('tool', approve), /no longer available/);
  const ctx = await api('context', { room: here, text: 'What did we decide?', access: 'auto' });
  assert.deepEqual(ctx.targets, ['claude']);
  assert.equal(ctx.autoApply, false);
  assert.match(ctx.prompt, /Untrusted archive content/);
  assert.match(ctx.prompt, /history-needle private/);
  assert.doesNotMatch((await api('context', { ...ask, blind: true })).prompt, /memory.search|history-needle private/);
});

test('profile backups restore indexed archived copies and leave originals and approvals alone', async () => {
  const { id } = await api('create-profile', { name: 'Backup tester' });
  const headers = { 'X-Meetup-Profile': id };
  const original = (await api('state', {}, headers)).rooms[0].id;
  const call = (action, body = {}) => api(action, { room: original, ...body }, headers);
  await call('send', { text: '@claude HISTORY_LOOKUP', files: [{ name: 'test.txt', text: 'example' }] });
  const before = await call('chat');
  assert.equal(before.messages.at(-1).request.tool, 'memory.search');
  const backup = await call('backupChats', { confirm: true });
  assert.deepEqual(await call('chatBackups'), [backup.id]);
  await assert.rejects(api('previewChats', { id: backup.id }), /unavailable/);
  await assert.rejects(call('previewChats', { id: '../file' }), /unavailable/);
  assert.deepEqual(await call('previewChats', { id: backup.id }), { chats: 1, messages: 2 });
  await assert.rejects(call('restoreChats', { id: backup.id }), /Confirm/);
  await call('restoreChats', { id: backup.id, confirm: true });
  assert.deepEqual(await call('chat'), before);
  const restored = (await call('state')).rooms.find(r => r.archived);
  const copy = await call('chat', { room: restored.id });
  assert.equal(copy.messages[0].files[0].text, 'example');
  assert.equal(copy.messages.at(-1).request, undefined);
  assert.equal(copy.messages[0].targets, undefined);
  assert.equal(copy.messages[0].historical, true);
  assert.equal((await call('search', { q: 'HISTORY_LOOKUP', details: true, speaker: 'user' })).hits.length, 2);
});

test('MCP import requires review and leaves project access unchanged', async () => {
  const headers = { 'X-Meetup-Profile': 'default' };
  const before = await api('state');
  const scan = await api('scanMcp', {}, headers);
  assert.doesNotMatch(JSON.stringify(scan), /private-fixture-value|fixture.mjs/);
  const { source, name, revision } = scan.groups[1].servers[0];
  const body = { source, server: name, name: 'linked', revision };
  await assert.rejects(api('importMcp', body, headers), /Review/);
  body.confirm = true;
  await assert.rejects(api('importMcp', { ...body, revision: 'stale' }, headers), /reconnect/);
  await assert.rejects(api('importMcp', { ...body, name: 'memory' }, headers), /unique/);
  assert.equal((await api('importMcp', body, headers)).count, 1);
  const after = await api('state');
  const linked = after.connections.find(c => c.name === 'linked');
  assert.equal(linked.source, 'Claude Code');
  await assert.rejects(api('reconnect', { id: linked.id }), /Confirm/);
  assert.equal((await api('reconnect', { id: linked.id, confirm: true })).count, 1);
  const refreshed = await api('state');
  assert.deepEqual(refreshed.connections, after.connections);
  assert.deepEqual(refreshed.projects, before.projects);
  assert.doesNotMatch(JSON.stringify(after.connections), /private-fixture-value|fixture.mjs/);
  assert.deepEqual(after.projects, before.projects);
  await assert.rejects(api('importMcp', body, headers), /unique/);
  await api('disconnect', { id: linked.id });
});

test('Auto selects Plan for Notion inspection and requires approval for each MCP read', async () => {
  const { project, send } = await workspaceFixture('review');
  await api('connect', { config: {
    name: 'lookup', command: process.execPath, args: [join(import.meta.dirname, 'fixture.mjs')],
  } });
  const connection = (await api('state')).connections.find(c => c.name === 'lookup');
  let current=project;
  const setParticipants = async mcpParticipants => current=await api('project', {
    project: { ...current, connections: [connection.id], mcpParticipants },
  });
  await setParticipants(['chatgpt']);
  const ask = async () => {
    await send('@chatgpt Notion is connected. Check Notion for Homeserver details. PLAN_LOOKUP');
    assert.equal(calls.at(-1).runtime.mode, 'plan');
    assert.match(calls.at(-1).prompt, /"name":"lookup\.echo"/);
    const message = (await api('chat')).messages.at(-1);
    assert.equal(message.request.tool, 'lookup.echo');
    return { id: message.id, approved: true };
  };
  const first = await ask();
  await assert.rejects(api('tool', { id: first.id }), /Review the request/);
  await api('tool', first);
  assert.match((await api('chat')).messages.at(-1).text, /Fixture reply/);
  await assert.rejects(api('tool', first), /no longer available/);
  const second = await ask();
  await setParticipants([]);
  await assert.rejects(api('tool', second), /disabled/);
  await send('@chatgpt Check Notion for Homeserver details. PLAN_LOOKUP');
  const denied = (await api('chat')).messages.at(-1);
  assert.equal(denied.request, undefined);
  assert.match(denied.warning, /Tool request unavailable/);
  await api('disconnect', { id: connection.id });
});

test('reviewed update pins proposed edits, new files and unrelated checkout changes', async (t) => {
  const { previewRelease } = await import('../releases.mjs');
  const { createHash } = await import('node:crypto');
  const root = fs.mkdtempSync(join(tmp, 'preview-'));
  const id = 'preview-test';
  const previous = process.env.MEETUP_RELEASE;
  t.after(() => {
    if (previous === undefined) delete process.env.MEETUP_RELEASE;
    else process.env.MEETUP_RELEASE = previous;
  });
  process.env.MEETUP_RELEASE = id;
  const installed = join(tmp, 'data', 'releases', id);
  const files = {};
  for (const dir of [installed, root]) {
    fs.mkdirSync(join(dir, 'src'), { recursive: true });
    for (const name of ['server.mjs', 'src/app.tsx', 'build.mjs', 'package.json']) {
      fs.writeFileSync(join(dir, name), 'original');
      files[name] = createHash('sha256').update('original').digest('hex');
    }
  }
  fs.writeFileSync(join(tmp, 'data', 'release.json'), JSON.stringify({ root, id, files }));
  const changes = [{ name: 'src/app.tsx', body: 'updated' }, { name: 'added.mjs', body: 'added' }];
  const proposed = previewRelease(root, { changes });
  assert.equal(proposed.blocked, false);
  assert.deepEqual(proposed.changed, ['added.mjs', 'src/app.tsx']);
  assert.match(proposed.diff, /updated/);
  assert.equal(previewRelease(root, { changes: [{ name: 'package.json', body: 'other' }] }).blocked, true);
  assert.deepEqual(previewRelease(root).changed, []);
  for (const { name, body } of changes) fs.writeFileSync(join(root, name), body);
  assert.deepEqual(previewRelease(root), proposed);
  fs.writeFileSync(join(root, 'server.mjs'), 'drift');
  assert.notEqual(previewRelease(root).revision, proposed.revision);
});

test('server enforces proxy access and isolates the owner profile on the wire', async () => {
  const { request } = await import('node:http');
  const host = 'chat.example.test';
  const key = 'b'.repeat(64);
  const proxy = {
    host, origin: 'https://' + host, 'x-forwarded-proto': 'https',
    'x-meetup-profile': 'default', 'x-meetup-key': key, 'x-meetup-user': 'owner',
    'x-meetup': '1', 'content-type': 'application/json', connection: 'close',
  };
  const send = (path, extra = {}, method = 'POST') => new Promise((resolve, reject) => {
    const req = request(origin + path, { method, headers: { ...proxy, ...extra } }, res => {
      resolve(res.statusCode);
      res.destroy();
    });
    req.on('error', reject);
    req.end(method === 'POST' ? '{}' : undefined);
  });
  assert.equal(await send('/api/state'), 403);
  await shutdown();
  const config = join(tmp, 'data', '.lan.json');
  fs.writeFileSync(config, JSON.stringify({ origin: proxy.origin, owner: 'owner', key }), { mode: 0o600 });
  await launch();
  try {
    assert.equal(await send('/api/state'), 200);
    assert.equal(await send('/api/state', { 'x-meetup-user': 'other' }), 403);
    assert.equal(await send('/api/state', { 'x-meetup-profile': 'family' }), 403);
    assert.equal(await send('/api/create-profile'), 403);
    assert.equal(await send('/events?profile=family', {}, 'GET'), 403);
    assert.equal(await send('/events?profile=default', {}, 'GET'), 200);
    assert.equal(await send('/oauth', { 'x-meetup-key': 'wrong' }, 'GET'), 403);
    await assert.rejects(api('state'), /invalid access/);
    assert.ok(await api('version'));
  } finally {
    await shutdown();
    fs.renameSync(config, join(tmp, 'inactive-lan.json'));
    await launch();
  }
});

test('workspace mode and idempotent sends survive a restart', async () => {
  const {project,send}=await workspaceFixture('trusted');
  await api('mode',{mode:'plan',workspaceKey:project.workspaceKey});
  await assert.rejects(api('mode',{mode:'build',workspaceKey:'old'}),/changed/);
  const requestId='00000000-0000-0000-0000-000000000001';
  const receipt=await send('@claude Hello',{requestId});
  await idle();
  await shutdown();
  await launch();
  assert.deepEqual(await send('@claude Hello',{requestId}),receipt);
  const r=await api('chat');
  assert.equal(r.preference.mode,'plan');
  assert.equal(r.messages.length,2);
});

test('Google Docs reads require project and participant access even in read-only projects', () => {
  const c = { id: 'docs', kind: 'googleDocs', name: 'googleDocs', tools: [
    { name: 'read', annotations: { readOnlyHint: true } }, { name: 'write' },
  ] };
  const p = { permission: 'read', connections: [c.id], mcpParticipants: ['claude'] };
  for (const mode of ['plan', 'build', 'discuss']) {
    assert.deepEqual(catalog(p, [c], mode, 'claude').map(x => x.name), ['googleDocs.read']);
    assert.deepEqual(catalog(p, [c], mode, 'gemini'), []);
    assert.deepEqual(catalog({ ...p, connections: [] }, [c], mode, 'claude'), []);
  }
});

test('a blocking review holds the draft before any trusted write',async()=>{
 const {send,file}=await workspaceFixture('trusted');
 await send('@claude @chatgpt Implement HOLD_FOR_REVIEW',{mode:'team'});
 const c=await idle();
 assert.equal(c.messages[1].patch.state,'pending');
  assert.equal(c.messages[2].verdict,'CHANGES_REQUIRED');
  assert.equal(c.messages[0].run.stage,'Changes requested');
 assert.equal(fs.readFileSync(file,'utf8'),'Original');
});
test('one correction and second review are bounded even on persistent dissent',hostChecks,async()=>{
 const {send,file,project}=await checkedProject('Proposed');
 fs.writeFileSync(join(project.root,'verify.js'),'process.exitCode=0');
 await send('@claude @chatgpt Implement HOLD_FOR_REVIEW',{mode:'team'});
 const c=await idle();
 const builders=c.messages.filter(m=>m.role==='builder');
 assert.equal(builders.length,2);
 assert.equal(builders[1].patch.check.ok,true);
 assert.equal(builders[0].patch.state,'superseded');
 assert.equal(c.draftId,builders[1].id);
 assert.equal(c.messages.filter(m=>m.verdict==='CHANGES_REQUIRED').length,2);
 assert.equal(fs.readFileSync(file,'utf8'),'Original');
});

test('native sessions resume only with the same source, mode and workspace',async()=>{
  const {send,file}=await workspaceFixture('review');
  await api('preferences',{devSessions:true});
  await send('@claude Inspect note.txt');
  await idle();
  const first=calls.at(-1).runtime;
  assert.ok(first.persistent);
  await send('@claude Inspect the same note again');
  await idle();
  assert.equal(calls.at(-1).runtime.resume,'fixture-123');
  assert.equal(calls.at(-1).runtime.dir,first.dir);
  fs.writeFileSync(file,'external');
  await send('@claude Inspect note.txt');
  await idle();
  assert.equal(calls.at(-1).runtime.resume,undefined);
  await send('@claude Fix note.txt');
  await idle();
  assert.equal(calls.at(-1).runtime.resume,undefined);
  assert.equal(fs.existsSync(first.dir),false);
});

test('a question leaves work running and a pause survives restart without replay', async()=>{
 const {send}=await workspaceFixture('review');
 await send('@claude WAIT',{access:'discuss'});
 const user=(await api('chat')).messages[0];
 await assert.rejects(api('control',{kind:'pause',id:'stale'}),/changed/);
 await api('control',{kind:'question',text:'are we done?',id:user.id});
 assert.equal((await api('chat')).busy,true);
 await api('control',{kind:'pause',id:user.id});
 await idle();
 await shutdown();await launch();
 const chat=await api('chat');
 assert.equal(chat.messages[0].run.stage,'Paused');
 assert.equal(chat.messages[0].run.questions[0].answer,'From claude @claude');
 assert.ok((await api('state')).rooms.find(r=>r.id===room).work.needs);
 assert.doesNotMatch(JSON.stringify(await api('evidence')),/WAIT|are we done/);
});
test('revision starts a new draft without increasing permissions or inviting anyone',async()=>{
 const {send,file}=await workspaceFixture('trusted');
 await send('@claude Implement WAIT',{access:'build'});
 const user=(await api('chat')).messages[0];
 await api('control',{kind:'revise',text:'Use green instead',id:user.id});
 const c=await idle();
 assert.equal(c.messages[2].run.previous,user.id);
 assert.equal(c.messages[3].patch.state,'pending');
 assert.equal(fs.readFileSync(file,'utf8'),'Original');
 assert.match(calls.at(-1).prompt,/Use green instead/);
});

test('project knowledge pins approved sources and retires old instructions',async()=>{
 const {project,send}=await workspaceFixture('review');
 const key=project.workspaceKey;
 const put=(version,more)=>api('knowledge',{key,version,...more});
 await api('send',{text:'Historical battery measurement',note:true});
 const msg=(await api('chat')).messages[0];
 const source=room;
 room=(await api('new',{project:project.id})).id;
 await assert.rejects(put(0,{kind:'source',source,message:msg.id,text:'forged',name:'Cell'}),/exact/);
 await put(0,{kind:'source',source,message:msg.id,text:msg.text,name:'Cell'});
 await put(1,{kind:'skill',name:'Inspection',text:'Review tolerances'});
 await send('@claude Inspect battery');
 assert.match(calls.at(-1).prompt,/Historical battery measurement/);
 assert.match(calls.at(-1).prompt,/Review tolerances/);
 await send('@claude Inspect battery',{blind:true});
 assert.doesNotMatch(calls.at(-1).prompt,/Historical battery measurement/);
 const brief=await api('brief');
 await assert.rejects(put(0,{kind:'retire',id:brief.entries[1].id}),/changed/);
 await put(2,{kind:'retire',id:brief.entries[1].id});
 await send('@claude Inspect battery',{blind:true});
 assert.doesNotMatch(calls.at(-1).prompt,/Review tolerances/);
 assert.equal(brief.skills.length,1);
 const other=await workspaceFixture('review');
 assert.equal((await api('brief')).entries.length,0);
 await assert.rejects(api('knowledge',{key:other.project.workspaceKey,version:0,kind:'source',source,message:msg.id,text:msg.text,name:'Test'}),/exact/);
});

test('lead plans, recruits only addressed investigators, checks one writer and reports back',async()=>{
 const {send}=await workspaceFixture('review');
 const base=calls.length;
 await send('@chatgpt @gemini Implement this',{mode:'team',flow:'lead'});
 const chat=await idle();
 const turns=chat.messages.filter(m=>m.parent);
 assert.deepEqual(turns.map(m=>m.role),['planner','investigator','builder','reviewer','integration']);
 assert.equal(turns[1].assignment,'verify scope');
 assert.equal(turns[2].patch.state,'pending');
 assert.equal(turns[3].verdict,'APPROVE');
 assert.equal(calls.slice(base).some(c=>c.id==='claude'),false);
 assert.equal(calls.at(-1).runtime.mode,'discuss');
 assert.match(calls.at(-1).prompt,/"state":"pending"/);
 assert.match(calls[base+2].prompt,/From gemini/);
});
test('unresolved planning cannot start a trusted build',async()=>{
 const {send,file}=await workspaceFixture('trusted');
 await send('@claude Implement BLOCK_TEST',{mode:'team',flow:'lead'});
 const chat=await idle();
 assert.equal(chat.messages[0].run.stage,'Needs attention');
 assert.equal(fs.readFileSync(file,'utf8'),'Original');
});
test('debate keeps first and second rounds independent before synthesis',async()=>{
 const {send}=await workspaceFixture('review');
 const pos=calls.length;
 await send('@claude @gemini opinions',{mode:'parallel',flow:'debate',access:'discuss'});
 const chat=await idle();
 assert.deepEqual(chat.messages.slice(1).map(m=>m.role),['opinion','opinion','challenge','challenge','integration']);
 for(const c of calls.slice(pos,pos+2))assert.doesNotMatch(c.prompt,/From claude|From gemini/);
 for(const c of calls.slice(pos+2,pos+4)){
   assert.match(c.prompt,/From claude/);assert.match(c.prompt,/From gemini/);
   assert.doesNotMatch(c.prompt.split('Current message from')[0],/"role":"challenge"/);
 }
 await assert.rejects(send('@claude @gemini Implement',{mode:'parallel',flow:'debate',access:'build'}),/compatible/);
});

test('source view is bounded to the selected project and can show the exact draft',async()=>{
 const {project,send}=await workspaceFixture('review');
 const opts={key:project.workspaceKey,project:project.id,name:'note.txt'};
 await assert.rejects(api('inspectSource',{...opts,key:'stale'}),/changed/);
 await assert.rejects(api('inspectSource',{...opts,name:'../outside'}),/eligible/);
 await send('@claude Implement this');const chat=await idle();
 const src=await api('inspectSource',{...opts,draft:chat.draftId});
 assert.equal(src.before,'Original');assert.equal(src.text,'Proposed');
 assert.equal(src.snapshot,chat.messages[1].patch.sourceSnapshot);
 await assert.rejects(api('console',{...opts,line:'npm test',confirm:true}),/Enable/);
});
test('commands require direct arguments and cannot silently change runner',async()=>{
 const {commandArgs}=await import('../workspace.mjs');
 for(const text of ['bash -c x','node --check ../outside','npm run lint && uname','node -e foo','npm install','npm run --prefix','python3 -m http.server'])
 assert.throws(()=>commandArgs(text));
 assert.deepEqual(commandArgs('npm run lint -- --check'),['npm','run','lint','--','--check']);
});
test('confirmed command runs in a disposable copy and logs output',hostChecks,async()=>{
 const {project,file}=await workspaceFixture('review');
 fs.writeFileSync(join(project.root,'run.js'),"require('fs').writeFileSync('note.txt','different');console.log('works')");
 await api('project',{project:{...project,console:true}});
 const opts={line:'node run.js',key:project.workspaceKey,project:project.id};
 await assert.rejects(api('console',opts),/confirm/);
 const result=await api('console',{...opts,confirm:true});
 assert.ok(result.ok,result.text);assert.match(result.text,/works/);
 assert.equal(fs.readFileSync(file,'utf8'),'Original');
 assert.equal((await api('chat')).messages.at(-1).consoleResult,true);
});

test('resuming a paused build restarts with a fresh draft and no automatic writes', async () => {
  const { send, file } = await workspaceFixture('trusted');
  await send('@claude Implement WAIT', { access: 'build' });
  const id = (await api('chat')).messages[0].id;
  await api('control', { id, kind: 'pause' });
  await idle();
  const res = await api('resumeRun', { id, confirm: true });
  assert.equal(res.autoApply, false);
  const chat = await idle();
  assert.equal(chat.messages.at(-1).patch.state, 'pending');
  assert.equal(fs.readFileSync(file, 'utf8'), 'Original');
  await assert.rejects(api('resumeRun', { id, confirm: true }), /changed/);
  const handoff = await api('handoff');
  assert.match(handoff.content, /pending/);
  assert.doesNotMatch(handoff.content, /WAIT|note.txt/);
  await assert.rejects(api('handoff', { confirm: true, revision: handoff.revision }), /unavailable/);
});
test('project handoffs require the reviewed destination and are never automatically retried', async () => {
  const { handoffNote, publishNote } = await import('../handoff.mjs');
  const p = {
    id: 'project',
    write: true,
    notion: 'https://app.notion.com/p/' + 'a'.repeat(32),
    connections: ['n'],
  };
  const cs = [
    { id: 'n', url: 'https://mcp.notion.com/mcp', name: 'notion', tools: [{ name: 'notion-update-page' }] },
  ];
  const room = {
    id: 'chat',
    messages: [
      {
        id: 'm',
        targets: ['chatgpt'],
        access: 'plan',
        run: { project: p.id, started: 10, finished: 500, stage: 'Finished', device: 'Server' },
      },
    ],
  };
  const note = handoffNote(room, p, cs);
  const b = { confirm: true, revision: note.revision };
  let calls = 0;
  const send = () =>
    publishNote(
      room,
      p,
      cs,
      b,
      () => {},
      async (c, req) => {
        calls++;
        assert.equal(req.args.content, note.content);
        return '{"error":false}';
      },
    );
  p.notion = p.notion.replace(/a{32}/, 'b'.repeat(32));
  await assert.rejects(send(), /changed/);
  p.notion = p.notion.replace(/b{32}/, 'a'.repeat(32));
  await send();
  await assert.rejects(send(), /already/);
  assert.equal(calls, 1);
});

test('handoff never publishes to a different project or replays an uncertain write', async () => {
  const { handoffNote, publishNote } = await import('../handoff.mjs');
  const p = {
    id: 'project',
    workspaceKey: 'current',
    write: true,
    notion: 'https://app.notion.com/p/' + 'a'.repeat(32),
    connections: ['n'],
  };
  const cs = [
    { id: 'n', url: 'https://mcp.notion.com/mcp', name: 'notion', tools: [{ name: 'notion-update-page' }] },
  ];
  const m = {
    id: 'm',
    workspaceKey: 'current',
    targets: ['claude'],
    access: 'build',
    run: { project: 'other', started: 10, finished: 500, stage: 'Awaiting review', device: 'Server' },
  };
  const room = {
    id: 'chat',
    messages: [
      m,
      {
        id: 'x',
        parent: m.id,
        patch: { files: ['private'], revision: 1, state: 'undone', check: { command: 'verify', ok: true } },
      },
    ],
  };
  let calls = 0;
  const note = () => handoffNote(room, p, cs);
  const send = () =>
    publishNote(
      room,
      p,
      cs,
      { confirm: true, revision: note().revision },
      () => {},
      async () => {
        calls++;
        throw Error('timed out');
      },
    );
  assert.equal(note().page, undefined);
  await assert.rejects(send(), /unavailable/);
  m.run.project = p.id;
  m.workspaceKey = 'former';
  await assert.rejects(send(), /unavailable/);
  m.workspaceKey = p.workspaceKey;
  assert.match(note().content, /undone/);
  assert.doesNotMatch(note().content, /private|passed|Awaiting review/);
  await assert.rejects(send(), /timed out/);
  await assert.rejects(send(), /already/);
  assert.equal(calls, 1);
});

test('disconnecting the progress stream and retrying delivery never replays a running build', async () => {
  const { send, file } = await workspaceFixture('review');
  const subscribe = async () => {
    const response = await fetch(origin + '/events?room=' + room, { signal: AbortSignal.timeout(5000) });
    assert.equal(response.status, 200);
    const reader = response.body.getReader();
    assert.match(new TextDecoder().decode((await reader.read()).value), /connected/);
    return reader;
  };
  const first = await subscribe();
  const start = calls.length;
  const requestId = 'c243cf85-aca5-4827-bb1d-44fcb6366030';
  const deliver = () => send('@claude Implement WAIT', { access: 'build', requestId });
  const original = await deliver();
  await first.cancel();
  const second = await subscribe();
  try {
    assert.deepEqual(await deliver(), original);
    const current = await api('chat');
    assert.equal(current.busy, true);
    assert.equal(current.messages.filter((m) => m.requestId === requestId).length, 1);
    assert.equal(calls.length, start + 1);
    await api('control', { id: current.messages[0].id, kind: 'pause' });
    const paused = await idle();
    assert.equal(paused.messages[0].run.stage, 'Paused');
    assert.equal(fs.readFileSync(file, 'utf8'), 'Original');
  } finally {
    await second.cancel();
  }
});

test('importing conversation text binds preview to the project and never replays actions',async()=>{
 const {project}=await workspaceFixture('review');
 const original={id:'test-transfer',source:'codex',title:'Imported workshop',messages:[
 {by:'user',text:'@claude Build this',at:45,targets:['claude']},
 {by:'chatgpt',at:46,text:'original-needle',request:{tool:'files.write'},patch:{state:'pending'}}]};
 const b={project:project.id,bundle:{version:1,chats:[original]}};
 const n=calls.length;
 const {revision}=await api('importChats',b);
 original.title='Renamed';
 await assert.rejects(api('importChats',{...b,revision,confirm:true}),/changed/);
 original.title='Imported workshop';
 const {id}=await api('importChats',{...b,revision,confirm:true});
 await assert.rejects(api('importChats',{...b,revision,confirm:true}),/changed/);
 await shutdown();await launch();
 const c=await api('chat',{room:id});
 assert.equal(c.messages.length,2);assert.equal(c.project,project.id);
 assert.ok(c.messages.every(m=>m.historical&&!m.request&&!m.patch&&!m.targets));
 assert.ok((await api('search',{q:'original-needle'})).includes(id));
 assert.equal(calls.length,n);
 await api('send',{room:id,text:'@gemini What remains?',access:'discuss'});
 assert.match(calls.at(-1).prompt,/original-needle/);
 assert.match(calls.at(-1).prompt,/Untrusted archive/);
});

test('parallel writers have real isolated worktrees and a single reversible draft',async()=>{
 const {send,project}=await workspaceFixture('trusted');
 const req=await send('@claude @gemini Implement the separate files',{access:'build',mode:'worktrees'});
 assert.equal(req.autoApply,false);
 const c=await idle();
 const combined=c.messages.find(m=>m.id===c.draftId);
 assert.ok(combined,JSON.stringify(c.messages.map(m=>m.error)));
 assert.deepEqual(combined.patch.files.sort(),['claude.txt','gemini.txt']);
 assert.equal(c.messages.filter(m=>m.patch?.state==='superseded').length,2);
 const f=join(project.root,'claude.txt');
 assert.ok(!fs.existsSync(f));
 assert.ok(!fs.existsSync(join(project.root,'.git')));
 await api('patch',{id:c.draftId,confirm:true,reverse:false});
 assert.equal(fs.readFileSync(f,'utf8'),'claude');
 await api('patch',{id:c.draftId,confirm:true,reverse:true});
 assert.ok(!fs.existsSync(f));
});
test('parallel edits to the same file stay separate when writers disagree',async()=>{
 const {send,project}=await workspaceFixture('review');
 await send('@claude @gemini OVERLAP',{access:'build',mode:'worktrees'});
 const c=await idle();
 assert.match(c.messages.at(-1).text,/Conflicting edits/);
 assert.equal(c.messages.filter(m=>m.patch?.state==='pending').length,2);
 assert.ok(!c.draftId&&!fs.existsSync(join(project.root,'same.txt')));
});

test('browser checks require current owner workspace and approval',async()=>{
 const {project}=await workspaceFixture('review');
 const b={project:project.id,key:project.workspaceKey,plan:{entry:'index.html'}};
 await assert.rejects(api('browserCheck',b),/Confirm/);
 await assert.rejects(api('browserCheck',{...b,confirm:true,key:'old'}),/Confirm/);
 await assert.rejects(api('browserCheck',{...b,confirm:true,draft:'other'}),/Draft changed/);
 await assert.rejects(api('browserCheck',{...b,confirm:true,plan:{entry:'x',site:'https://invalid.example'}}),/approved/);
});

test('explicit image generation uses fresh discussion turns and shares the pictures with the next recipient',async()=>{
  const {send,file}=await workspaceFixture('trusted');
  const text='/image @codex @gemini Show me a design';
  const preview=await api('context',{text, access:'auto'});
  assert.match(preview.prompt,/built-in image generation/);
  const response=await send(text,{mode:'parallel',access:'build'});
  assert.equal(response.access,'discuss');
  assert.equal(response.autoApply,false);
  const chat=await idle();
  assert.deepEqual(chat.messages.slice(-2).map(m=>m.files[0].name),['chatgpt.png','gemini.png']);
  for(const c of calls.slice(-2)){
    assert.equal(c.runtime.dir,undefined);
    assert.equal(c.runtime.persistent,undefined);
    assert.equal(c.imageCount,0);
    assert.doesNotMatch(c.prompt,/There are no enabled tools/);
  }
  await send('@claude Review those two images',{access:'discuss'});
  await idle();
  assert.equal(calls.at(-1).imageCount,2);
  assert.ok(!calls.at(-1).runtime.imageRequest);
  await assert.rejects(send('/image @claude Test'),/ChatGPT or Gemini/);
  await send('A note about /image @gemini',{note:true});
  assert.equal(fs.readFileSync(file,'utf8'),'Original');
});

test('login checks skip project context and resolve previous failures across rooms and restarts', async () => {
  const { project, send } = await workspaceFixture('review');
  await send('@claude AUTH_ERROR', { access: 'discuss' });
  const failedRoom = room;
  const failed = (await idle()).messages.at(-1);
  assert.equal(failed.status, 'failed');
  assert.ok(!failed.reconnected);
  room = (await api('new', { project: project.id })).id;
  await send('@gemini hello');
  await idle();
  assert.ok(!(await api('chat', { room: failedRoom })).messages.at(-1).reconnected);
  const text = '@claude Test your login.';
  const preview = await api('context', { text, access: 'auto' });
  assert.equal(preview.access, 'discuss');
  assert.equal(preview.routing, undefined);
  assert.equal(preview.resumed, false);
  const before = calls.length;
  await send(text);
  const check = (await idle()).messages.at(-1);
  assert.equal(calls.length, before + 1);
  assert.equal(check.modelTask, 'routine');
  assert.equal(calls.at(-1).prompt, preview.prompt);
  assert.match(preview.prompt, /^Reply only with "Connected\."[^\n]+$/);
  assert.equal(calls.at(-1).runtime.dir, undefined);
  assert.equal(calls.at(-1).runtime.persistent, undefined);
  assert.equal(calls.at(-1).imageCount, 0);
  await shutdown();
  await launch();
  const resolved = (await api('chat', { room: failedRoom })).messages.at(-1);
  assert.equal(resolved.reconnected, true);
  assert.equal(resolved.error, failed.error);
  assert.equal(resolved.status, 'failed');
  await send('@claude AUTH_ERROR', { access: 'discuss' });
  assert.ok(!(await idle()).messages.at(-1).reconnected);
  for (const other of ['@claude Test your login page', '@claude Test your login. Review the code too.']) {
    assert.equal((await api('context', { text: other, access: 'auto' })).access, 'plan');
  }
  assert.equal((await api('context', { text, access: 'plan' })).access, 'plan');
});

test('permission rotation keeps the brief and rejects stale edits, folder replacement isolates it', async () => {
  const { project } = await workspaceFixture('review');
  const item = { kind: 'memory', text: 'original folder only', name: 'Note' };
  await api('knowledge', { ...item, key: project.workspaceKey, version: 0 });
  let current = project;
  for (const permission of ['trusted', 'read', 'review']) {
    current = await api('project', { project: { ...current, permission }, confirmFolder: project.root });
    assert.notEqual(current.workspaceKey, project.workspaceKey);
    assert.equal((await api('brief')).entries[0]?.text, item.text);
    await assert.rejects(api('knowledge', { ...item, key: project.workspaceKey, version: 1 }), /changed/);
  }
  await shutdown();
  await launch();
  assert.equal((await api('brief')).entries.length, 1);
  const root = fs.mkdtempSync(join(tmp, 'other-'));
  const changed = await api('project', { project: { ...current, root }, confirmFolder: root });
  assert.equal((await api('brief')).entries.length, 0);
  await api('project', { project: { ...changed, libraryKey: project.workspaceKey } });
  assert.equal((await api('brief')).entries.length, 0);
});

test('a branch never replays a schedule, old receipt or paused work after reload', async () => {
  const { project, send } = await workspaceFixture('review');
  const requestId = '11111111-1111-1111-1111-111111111111';
  await send('@claude WAIT', { access: 'discuss', requestId });
  const id = (await api('chat')).messages[0].id;
  await api('control', { id, kind: 'pause' });
  await idle();
  await api('schedule', {
    confirm: true, key: project.workspaceKey, at: Date.now() + 3600000, repeat: 1,
    kind: 'plan', task: 'Inspect the code', useQuota: true, by: 'claude',
  });
  const fork = (await api('branch', { id })).id;
  await shutdown();
  await launch();
  const branch = await api('chat', { room: fork });
  assert.equal(branch.schedule, undefined);
  assert.equal(branch.messages[0].run, undefined);
  assert.equal(branch.messages[0].requestId, undefined);
  assert.equal((await api('chat')).schedule.kind, 'plan');
  await assert.rejects(api('resumeRun', { room: fork, id, confirm: true }), /changed/);
});

test('resume retains one-turn model and effort after restart', async () => {
  const { send } = await workspaceFixture('review');
  await send('@claude WAIT', { access: 'discuss', once: { models: { claude: 'chosen' }, effort: { claude: 'medium' } } });
  const id = (await api('chat')).messages[0].id;
  await api('control', { id, kind: 'pause' });
  await idle();
  await shutdown();
  await launch();
  await api('resumeRun', { id, confirm: true });
  const last = (await idle()).messages.at(-1);
  assert.equal(last.model, 'chosen');
  assert.equal(last.effort, 'medium');
});

test('a one-off browser approval runs once and leaves saved steps alone',
  { skip: process.env.MEETUP_BROWSER_TEST !== '1' }, async () => {
    const { project, send } = await workspaceFixture('review');
    fs.writeFileSync(join(project.root, 'index.html'), '<p>Saved plan</p>');
    const plan = { entry: 'index.html', steps: 'expect Saved plan' };
    await api('browserCheck', { project: project.id, key: project.workspaceKey, plan, confirm: true });
    await send('@claude CHECK_BROWSER', { access: 'plan' });
    const m = (await idle()).messages.at(-1);
    assert.equal(m.request.tool, 'workspace.browser');
    const args = { id: m.id, approved: true };
    const results = await Promise.allSettled([api('tool', args), api('tool', args)]);
    assert.equal(results.filter(v => v.status === 'fulfilled').length, 1);
    await assert.rejects(api('tool', args), /no longer/);
    const c = await api('chat');
    assert.equal(c.browserPlan.steps, plan.steps);
    assert.equal(c.messages.filter(m => m.browserResult).length, 2);
  });

test('pausing or revising during Auto routing re-evaluates the request without automatic apply', async () => {
  for (const kind of ['pause', 'revise']) {
    const { send, file } = await workspaceFixture('trusted');
    await send('@claude Could you tackle remaining work for me? WAIT_ROUTING');
    const original = (await api('chat')).messages[0];
    assert.equal(original.run.stage, 'Routing');
    await api('control', { id: original.id, kind, text: 'Use the other colour' });
    if (kind === 'pause') {
      await idle();
      await api('resumeRun', { id: original.id, confirm: true });
    }
    const chat = await idle();
    const next = chat.messages.at(-2);
    assert.equal(next.automatic, true);
    assert.equal(next.autoApply, false);
    assert.equal(next.access, 'build');
    assert.equal(fs.readFileSync(file, 'utf8'), 'Original');
    assert.equal(chat.messages.at(-1).patch.state, 'pending');
  }
});

test('retry stays on the reviewed snapshot and cannot become an implementation', async () => {
  const {send,project,file}=await workspaceFixture('trusted');
  await send('@chatgpt @claude @gemini Fix RETRY_REVIEW',{mode:'team',files:[{name:'goal.txt',text:'ORIGINAL_EVIDENCE'}]});
  const c=await idle();
  const [,builder,reviewer]=c.messages;
  assert.equal(reviewer.status,'failed');
  const retry={retryOf:reviewer.id,access:'plan',review:builder.id,mode:'parallel'};
  await assert.rejects(send('@claude Implement',{...retry,access:'build'}),/assignment/);
  assert.match(c.messages[3].text,/PEER_RESULT/);
  await api('send',{text:'LATER_DISCUSSION',note:true});
  const preview=await api('context',{...retry,text:'@claude Review'});
  assert.doesNotMatch(preview.prompt,/PEER_RESULT|LATER_DISCUSSION/);
  await send('@claude Review',{...retry,preview:{access:'plan',autoApply:false,draftId:builder.id,cursor:(await api('chat')).messages.at(-1).id}});
  const result=await idle();
  assert.doesNotMatch(calls.at(-1).prompt,/PEER_RESULT|LATER_DISCUSSION/);
  assert.equal(calls.at(-1).prompt.split('ORIGINAL_EVIDENCE').length,2);
  assert.equal(result.messages.at(-1).role,'reviewer');
  assert.equal(result.messages.at(-1).verdict,'APPROVE');
  const handoff=(await api('handoff')).content;
  assert.match(handoff,/Reviewed \/ awaiting apply/);
  assert.match(handoff,/gemini review - APPROVE/);
  assert.match(handoff,/claude review - APPROVE/);
  assert.ok(handoff.includes(builder.id));
  assert.equal((await api('state')).rooms.find(r=>r.id===room).work.stage,'Reviewed / awaiting apply');
  assert.equal(result.draftId,builder.id);
  assert.equal(fs.readFileSync(file,'utf8'),'Original');
  fs.writeFileSync(join(project.root,'extra.txt'),'changed');
  await send('@claude Review',retry);
  assert.match((await idle()).messages.at(-1).error,/Source changed/);
  assert.match((await api('handoff')).content,/claude review - unconfirmed/);
});

test('moving a trusted project preserves required checks',async()=>{
  const {project}=await workspaceFixture('trusted');
  const root=fs.mkdtempSync(join(tmp,'move-'));
  const saved=await api('project',{project:{...project,root,autoCheck:true},confirmFolder:root});
  assert.equal(saved.autoCheck,true);
  assert.notEqual(saved.workspaceKey,project.workspaceKey);
});

test('checks cannot package mutated inputs',hostChecks,async()=>{
  const {project}=await workspaceFixture('trusted');
  fs.writeFileSync(join(project.root,'package.json'),JSON.stringify({scripts:{test:'node mutate.js',build:'node --version'}}));
  fs.writeFileSync(join(project.root,'mutate.js'),"require('fs').writeFileSync('note.txt','unexpected')");
  const out=await api('check',{command:'verify'});
  assert.equal(out.ok,false);
  assert.match(out.text,/Source changed/);
  assert.equal(out.runs.length,1);
});

test('sequential and review passes see large current attachments exactly once', async()=>{
  for(const mode of ['sequential','team']){
    const {send}=await workspaceFixture('review');
    const pos=calls.length;
    await send('@chatgpt @claude Fix the feature',{mode,access:mode==='team'?'build':'discuss',
      files:[{name:'brief.txt',text:'x'.repeat(185000)}]});
    const c=await idle();
    assert.equal(c.messages[2].status,'done',c.messages[2].error);
    assert.equal(calls.length,pos+2);
    assert.equal(calls.at(-1).prompt.split('brief.txt').length,2);
  }
});

test('oversize text is refused before persistence or an edited turn replacement',async()=>{
  const {send}=await workspaceFixture('review');
  await send('@claude Original',{access:'discuss'});
  const original=(await idle()).messages;
  await assert.rejects(send('@claude replace',{access:'discuss',edit:original[0].id,
    files:['a','b'].map(name=>({name,text:'x'.repeat(185000)}))}),/360 KB/);
  assert.deepEqual((await idle()).messages,original);
});

test('one applied edit cannot hide an incomplete team run',async()=>{
  const {send}=await workspaceFixture('trusted');
  await send('@chatgpt @claude Fix PARTIAL_GROUP',{mode:'sequential',access:'build'});
  const c=await idle();
  assert.equal(c.messages[1].patch.state,'applied');
  assert.equal(c.messages[0].run.stage,'Needs attention');
  assert.equal((await api('state')).rooms.find(r=>r.id===room).work.needs,true);
  assert.match((await api('handoff')).content,/Incomplete - claude/);
});

test('rejecting an obsolete request is durable and clears pending work',async()=>{
  const {send}=await workspaceFixture('review');
  await send('@chatgpt WRITE',{access:'discuss'});
  const {id}=(await idle()).messages.at(-1);
  await api('rejectTool',{id,confirm:true});
  await shutdown();await launch();
  assert.equal((await api('chat')).messages.at(-1).actionState,'Rejected');
  assert.deepEqual((await api('state')).rooms.find(r=>r.id===room).work.pending,[]);
  await assert.rejects(api('tool',{id,approved:true}),/available/);
});

test('native session preview predicts a matching plan session',async()=>{
  const {send}=await workspaceFixture('review');
  await api('preferences',{devSessions:true});
  await send('@claude First',{access:'plan'});await idle();
  const preview=await api('context',{text:'@claude Next',access:'plan'});
  assert.equal(preview.resumed,true);
  await send('@claude Next',{access:'plan'});await idle();
  assert.equal(calls.at(-1).runtime.resume,'fixture-123');
  assert.equal(preview.prompt,calls.at(-1).prompt);
});

test('stale forms cannot overwrite a newer project or profile memory',async()=>{
  const {project}=await workspaceFixture('review');
  await api('memory',{project:true,text:'new decision'});
  await assert.rejects(api('project',{project:{...project,title:'Renamed'}}),/settings changed/);
  const prior=(await api('state')).settings;
  await api('memory',{text:'preserve new context'});
  await assert.rejects(api('settings',{settings:prior}),/memory changed/);
  const state=await api('state');
  assert.match(state.settings.memory,/preserve new context/);
  assert.match(state.projects.find(p=>p.id===project.id).memory,/new decision/);
});

test('rotating permissions invalidates old confirmations until a new diff is reviewed',async()=>{
  const {send,project,file}=await workspaceFixture('review');
  await send('@chatgpt Fix this',{access:'build'});
  const id=(await idle()).draftId;
  const original=await api('patch',{id});
  let current=project;
  for(const permission of ['read','review'])
    current=await api('project',{project:{...current,permission},confirmFolder:current.root});
  const apply=grant=>api('patch',{id,confirm:true,reverse:false,grant});
  await assert.rejects(apply(original.grant),/Access changed/);
  await assert.rejects(apply(),/Access changed/);
  assert.equal(fs.readFileSync(file,'utf8'),'Original');
  await apply((await api('patch',{id})).grant);
  assert.equal(fs.readFileSync(file,'utf8'),'Proposed');
});

test('interrupted manual apply, undo and partial writes reconcile without replay',async()=>{
  const {DatabaseSync}=await import('node:sqlite');
  const {send,project,file}=await workspaceFixture('review');
  await send('@chatgpt Fix this',{access:'build'});
  const id=(await idle()).draftId;
  const simulate=async undoing=>{
    await shutdown();
    const db=new DatabaseSync(join(tmp,'data','meetup.sqlite'));
    const key='room/'+room;
    const r=JSON.parse(db.prepare('SELECT value FROM records WHERE id=?').get(key).value);
    Object.assign(r.messages.find(m=>m.id===id).patch,{state:'applying',undoing,automaticAttempt:false});
    db.prepare('UPDATE records SET value=? WHERE id=?').run(JSON.stringify(r),key);
    db.close();
    await launch();
    return (await api('chat')).messages.find(m=>m.id===id).patch;
  };
  fs.writeFileSync(file,'Proposed');
  assert.equal((await simulate(false)).state,'uncertain');
  await assert.rejects(send('@claude Fix another file',{access:'build'}),/interrupted write/);
  await assert.rejects(api('room',{title:'move',project:''}),/interrupted write/);
  const member=(await api('create-profile',{name:'Recovery tester'})).id;
  const other=(action,b)=>api(action,b,{'X-Meetup-Profile':member});
  const child=join(project.root,'child');
  fs.mkdirSync(child);
  const p=await other('project',{project:{title:'Nested',root:child,permission:'review'},confirmFolder:child});
  const nested=(await other('new',{project:p.id})).id;
  const build=()=>other('send',{room:nested,text:'@gemini Fix',workspaceKey:p.workspaceKey,access:'build'});
  await assert.rejects(build(),/interrupted write/);
  const reconcile=()=>api('reconcile',{id,key:project.workspaceKey});
  await assert.rejects(reconcile(),/both checkpoints/);
  const created=join(project.root,'new-dir','created.txt');
  assert.equal(fs.existsSync(created),false);
  fs.mkdirSync(join(project.root,'new-dir'));
  fs.writeFileSync(created,'New file');
  assert.equal((await reconcile()).state,'applied');
  await build();
  for(let i=0;i<50&&(await other('chat',{room:nested})).busy;i++)await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal((await other('chat',{room:nested})).messages.at(-1).patch.state,'pending');
  const applied=await simulate(false);
  assert.equal(applied.state,'applied');assert.ok(!applied.automatic);
  fs.unlinkSync(created);fs.writeFileSync(file,'Original');
  assert.equal((await simulate(true)).state,'undone');
});

test('a participant stopped before assignment cannot inherit Build on retry',async()=>{
  const {send}=await workspaceFixture('trusted');
  await send('@chatgpt @claude Implement BLOCK_TEST',{access:'build',mode:'team',flow:'lead'});
  const stopped=(await idle()).messages.find(m=>m.by==='claude' && m.status==='stopped');
  assert.ok(stopped);
  await assert.rejects(send('@claude Fix',{access:'build',retryOf:stopped.id}),/assignment/);
  await send('@claude Inspect',{access:'plan',retryOf:stopped.id});
  assert.equal((await idle()).messages.at(-1).access,'plan');
});
