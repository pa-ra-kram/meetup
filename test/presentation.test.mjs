import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewProgress, chatRows, checkSummary, hasDrafts, waitForRelease, safeToReload, canRestart, profileOnReload } from '../presentation.mjs';
import { defaults, promptFor } from '../core.mjs';

const report = { ok: true, runs: [{ command: 'npm', ok: true }, { command: 'build', ok: true }] };
test('simple chat groups routine updates without changing message indices or history', () => {
  const pass = { by: 'tool', check: report, text: 'log' };
  const messages = [
    { by: 'user', text: 'Applied something' },
    pass, { by: 'tool', text: 'Applied file.js' }, pass,
    { by: 'chatgpt', text: 'Done' },
  ].map((m, i) => ({ ...m, id: String(i) }));
  const original = structuredClone(messages);
  assert.equal(defaults.developerMode, false);
  assert.deepEqual(chatRows(messages, false), [
    { index: 0, end: 1, label: '' },
    { index: 1, end: 4, label: 'Changes applied and checks passed' },
    { index: 4, end: 5, label: '' },
  ]);
  assert.ok(chatRows(messages, true).every(row => !row.label));
  assert.equal(chatRows(messages, false, '2')[2].label, '');
  assert.deepEqual(messages, original);
});

test('simple chat leaves failures, approvals, pins and external results visible', () => {
  const messages = [
    { check: { ok: false } }, { check: report, warning: 'Check this' },
    { check: report, error: 'Stopped' }, { check: report, pinned: true },
    { check: report, request: { tool: 'read' } }, { text: 'Reverted file.js' },
    { text: 'notion.notion-fetch' }, { text: 'Applied old.js', historical: true },
  ].map((m, i) => ({ by: 'tool', id: String(i), text: '', ...m }));
  assert.ok(chatRows(messages, false).every(row => !row.label));
});

test('large MCP manuals leave room for Notion requests without changing argument constraints', () => {
  const manual = 'manual '.repeat(52000);
  const schema = {
    type: 'object', required: ['id'],
    properties: { id: { type: 'string', description: manual }, description: { type: 'string' } },
    additionalProperties: false,
  };
  const tools = [{ name: 'office.notion-fetch', inputSchema: schema }];
  for (const mode of ['plan', 'build']) {
    const prompt = promptFor('chatgpt', [], { by: 'user', text: 'Check Notion' }, defaults, {}, {}, tools, mode);
    assert.ok(prompt.length < 10000);
    assert.ok(prompt.includes('office.notion-fetch'));
    assert.ok(prompt.includes('"required":["id"]'));
    assert.ok(prompt.includes('"description":{"type":"string"}'));
    assert.ok(prompt.includes('"additionalProperties":false'));
    assert.ok(prompt.endsWith('"text":"Check Notion"}'));
  }
  assert.equal(schema.properties.id.description, manual);
});

const log = '\u2139 pass 58\n\u2139 fail 0\n\u2139 skipped 8\n';

test('compact check summaries use final counts and preserve independent build outcomes', () => {
  assert.equal(checkSummary(report, log), 'Tests passed (58 passed, 0 failed, 8 skipped) / Build passed');
  const failed = { ok: false, runs: [report.runs[0], { command: 'build', ok: false }] };
  assert.equal(checkSummary(failed, ''), 'Tests passed / Build failed');
  assert.equal(checkSummary({ ...report, ok: false }, ''), 'Checks incomplete / Tests passed / Build passed');
  assert.equal(checkSummary({ ...report, attempts: 2 }, log + '\n\nFinal checks\n# pass 1\n# fail 0\n# skipped 0'),
    'Tests passed (1 passed, 0 failed, 0 skipped) / Build passed / After one repair');
});

test('developer mode leaves full participant evidence unchanged', () => {
  const context = developerMode => promptFor('claude', [{ by: 'tool', check: report, text: log }],
    { by: 'user', text: 'Review' }, { ...defaults, developerMode }, {}, {});
  assert.equal(context(true), context(false));
  assert.ok(context(false).includes('pass 58'));
});

test('restart waits for the requested ready release and detects rollback or timeout', async () => {
  const pause = async () => {};
  const states = [{ release: 'old', updating: true }, null, { release: '' }, { release: 'new' }];
  await waitForRelease(async () => {
    const state = states.shift();
    if (!state) throw Error('disconnected');
    return state;
  }, 'new', 'old', pause);
  assert.equal(states.length, 0);
  const poll = release => waitForRelease(async () => ({ release }), 'new', 'old', pause);
  await assert.rejects(poll('old'), /previous version/);
  await assert.rejects(poll('other'), /different version/);
  await assert.rejects(poll(''), /could not be verified/);
});

test('reload protects open and background drafts without counting stale active copies', () => {
  assert.equal(hasDrafts('a', {}, { a: { draft: 'sent' } }), false);
  assert.equal(hasDrafts('a', { files: [{}] }, {}), true);
  assert.equal(hasDrafts('a', {}, { b: { draft: 'unsent' } }), true);
  assert.equal(hasDrafts('a', {}, { b: { review: 'proposal' } }), true);
});

test('restart shortcut requires a pinned, eligible checkout and reload protects other work', () => {
  const update = { current: 'installed', revision: 'next', changed: ['src/app.tsx'] };
  assert.equal(canRestart(update), true);
  for (const override of [{ current: '' }, { revision: '' }, { changed: [] }, { blocked: true }, { error: 'stale' }])
    assert.equal(canRestart({ ...update, ...override }), false);
  const reload = (modal, room, unsent = false, sending = false, active = 'a') =>
    safeToReload(unsent, sending, modal, room, active, 'a');
  assert.equal(reload('', undefined), true);
  assert.equal(reload('Changes', 'a'), true);
  assert.equal(reload('Changes', 'b'), false);
  assert.equal(reload('Project', 'a'), false);
  assert.equal(reload('', undefined, true), false);
  assert.equal(reload('', undefined, false, true), false);
  assert.equal(reload('', undefined, false, false, 'b'), false);
});

test('only a tab previously using the default profile resumes it after restart', () => {
  assert.equal(profileOnReload({ meetupProfile: 'default' }), 'default');
  for (const entry of [null, {}, { meetupProfile: '' }, { meetupProfile: 'family' }])
    assert.equal(profileOnReload(entry), '');
});

test('progress counts missing reviewers and never carries approvals across rounds', () => {
  const user = { mode: 'team', access: 'build', targets: ['a', 'b', 'c'] };
  const draft = { by: 'a', patch: { sourceSnapshot: 'same' } };
  const approved = { by: 'b', role: 'reviewer', status: 'done', snapshot: 'same', verdict: 'APPROVE' };
  const all = [draft, approved, { ...approved, by: 'c' }];
  assert.deepEqual(reviewProgress(user, all), { approved: 2, total: 2 });
  assert.deepEqual(reviewProgress(user, [...all, draft, approved, { by: 'c', status: 'failed' }]),
    { approved: 1, total: 2 });
  assert.deepEqual(reviewProgress(user, [...all, draft, { ...approved, snapshot: 'old' }]),
    { approved: 0, total: 2 });
  assert.equal(reviewProgress({ ...user, mode: 'parallel' }, all), undefined);
});

import {readableReply,reviewStage,resolvedReviews} from '../presentation.mjs';

test('conversation labels keep literal output and history intact',()=>{
  const m={role:'reviewer',status:'done',by:'claude',verdict:'APPROVE',text:'APPROVE'};
  assert.equal(readableReply(m),'**Approved**');
  assert.equal(readableReply({...m,historical:true}),'APPROVE');
  assert.equal(readableReply({...m,role:'builder'}),'APPROVE');
  assert.equal(readableReply({...m,role:'planner',text:'Decision needed\nBLOCKED'}),'Decision needed\n\n**Needs your input**');
  assert.equal(readableReply({...m,text:'Yes\nSuggested memory: yoga',suggestion:'yoga'}),'Yes');
  assert.equal(readableReply({...m,text:'Yes\n```meetup\n{}\n```',request:{}}),'Yes');
  assert.equal(m.text,'APPROVE');
});

test('a successful retry resolves only the warning for its source and its reviewer',()=>{
  const task={by:'user',id:'t',targets:['a','b'],run:{project:'x'}};
  const draft={id:'d',parent:'t',patch:{sourceSnapshot:'same',state:'pending'}};
  const failed={id:'bad',parent:'t',role:'reviewer',reviewDraft:'d',by:'b',status:'failed'};
  const retry={by:'user',id:'r',retryOf:'bad',run:{project:'x',finished:1}};
  const answer={...failed,parent:'r',id:'ok',snapshot:'same',verdict:'APPROVE',status:'done'};
  const resolved=()=>[...resolvedReviews([task,draft,failed,retry,answer])];
  assert.deepEqual(resolved(),['d','bad']);
  assert.equal(reviewStage(draft,[answer]),'Reviewed / awaiting apply');
  answer.verdict='CHANGES_REQUIRED';
  assert.deepEqual(resolved(),['bad']);
  assert.equal(reviewStage(draft,[answer]),'Changes requested');
  answer.snapshot='different';
  assert.deepEqual(resolved(),[]);
  assert.equal(reviewStage(draft,[answer]),'Awaiting review');
  answer.reviewDraft='other'; answer.snapshot='same';
  assert.deepEqual(resolved(),[]);
});
