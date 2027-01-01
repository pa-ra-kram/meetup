import test from 'node:test';
import assert from 'node:assert/strict';
import { scheduleCheck, runDue } from '../schedule.mjs';

test('consume before dispatch and skip missed repeats, never run after access change', async () => {
  const room = { id: 'room', project: 'p' },
    project = { id: 'p', workspaceKey: 'key', write: true, root: 'sample' };
  let calls = 0,
    recorded;
  const profile = {
    rooms: [room],
    projects: [project],
    jobs: new Map(),
    persist: (r) => (recorded = structuredClone(r.schedule)),
    api: async (op, args) => {
      assert.equal(op, 'check');
      assert.deepEqual(args, { room: 'room', command: 'verify' });
      assert.ok(recorded.at > 86400100);
      calls++;
      return { ok: true, snapshot: 'sample' };
    },
  };
  const req = { at: 100, repeat: 1, confirm: true, key: 'key' };
  assert.throws(() => scheduleCheck(room, project, { ...req, confirm: false }, 0));
  scheduleCheck(room, project, req, 0);
  profile.jobs.set('room', true);
  await runDue(profile, 86400100);
  assert.equal(calls, 0);
  profile.jobs.clear();
  await runDue(profile, 86400100);
  await runDue(profile, 86400100);
  assert.equal(room.schedule.result, 'Passed');
  assert.equal(calls, 1);
  project.workspaceKey = 'new';
  await runDue(profile, 172800100);
  assert.equal(room.schedule.at, null);
  assert.equal(room.schedule.result, 'Access changed');
  assert.equal(calls, 1);
});
test('one-shot failed checks are not replayed', async () => {
  const room = { id: 'room', project: 'p' },
    project = { id: 'p', workspaceKey: 'key', write: true, root: 'sample' };
  scheduleCheck(room, project, { at: 50, repeat: 0, key: 'key', confirm: true }, 0);
  let calls = 0;
  const profile = {
    rooms: [room],
    projects: [project],
    jobs: new Map(),
    persist() {},
    api: async () => {
      calls++;
      throw Error('offline');
    },
  };
  await runDue(profile, 50);
  await runDue(profile, 200);
  assert.equal(calls, 1);
  assert.equal(room.schedule.result, 'Unavailable');
});
test('scheduled tasks require quota consent and cannot invite a second participant or run over a draft', async () => {
  const r = { id: 'r', project: 'p', messages: [] },
    p = { id: 'p', root: 'dir', workspaceKey: 'key', write: true };
  const opts = {
    key: 'key',
    at: 100,
    repeat: 1,
    kind: 'build',
    by: 'claude',
    confirm: true,
    task: 'Implement a task',
  };
  assert.throws(() => scheduleCheck(r, p, opts, 0), /quota/);
  opts.useQuota = true;
  assert.throws(() => scheduleCheck(r, p, { ...opts, task: '@gemini work too' }, 0));
  scheduleCheck(r, p, opts, 0);
  let count = 0;
  const profile = {
    rooms: [r],
    projects: [p],
    persist() {},
    jobs: new Map(),
    scheduledTurn() {
      count++;
    },
  };
  r.draftId = 'old';
  await runDue(profile, 111);
  assert.equal(count, 0);
  assert.equal(r.schedule.result, 'Pending review');
  delete r.draftId;
  await runDue(profile, 86400111);
  assert.equal(count, 1);
  await runDue(profile, 86400112);
  assert.equal(count, 1);
});
test('a browser schedule freezes the reviewed steps and never includes the active draft', async () => {
  const plan = { entry: 'x.html', steps: 'expect saved' };
  const r = { id: 'r', project: 'p', messages: [], draftId: 'x', browserPlan: plan },
    p = { id: 'p', root: 'dir', workspaceKey: 'key', write: true };
  const opts = { key: 'key', at: 100, repeat: 0, kind: 'browser', plan, confirm: true };
  assert.throws(() => scheduleCheck(r, p, { ...opts, plan: {} }, 0), /saved steps/);
  scheduleCheck(r, p, opts, 0);
  plan.steps = 'changed';
  let ran;
  await runDue(
    {
      rooms: [r],
      projects: [p],
      persist() {},
      jobs: new Map(),
      api: async (op, b) => {
        ran = { op, b };
        return { ok: true };
      },
    },
    200,
  );
  assert.equal(ran.op, 'browserCheck');
  assert.equal(ran.b.plan.steps, 'expect saved');
  assert.ok(!ran.b.draft);
});

test('retrying a missed run preserves the next repeat and cannot execute twice',async()=>{
  const s={kind:'verify',key:'k',project:'p',repeat:1,at:1000,retryAt:100};
  let calls=0;
  const profile={rooms:[{id:'r',project:'p',schedule:s}],projects:[{id:'p',workspaceKey:'k',write:true}],
    jobs:new Map(),persist(){},api(){calls++;return {ok:true}}};
  await runDue(profile,110);await runDue(profile,120);
  assert.equal(calls,1);assert.equal(s.at,1000);
});
test('branching preserves the last human recipient and skips scheduled work',async()=>{
  const {actions}=await import('../actions.mjs');
  const {route}=await import('../core.mjs');
  const rooms=[];
  const r={id:'base',messages:[{by:'user',targets:['chatgpt']},{id:'b',by:'user',scheduled:true,targets:['claude']}]};
  await actions('branch',{id:'b'},r,{rooms,jobs:new Map(),persist(){}});
  assert.deepEqual(route('continue',rooms[0].messages),['chatgpt']);
});
test('recent images are preferred and current references count once',async()=>{
  const {imageContext}=await import('../core.mjs');
  const m=id=>({id,files:[{image:'1234',name:id}]});
  const history=['old','last','new'].map(m);
  const {images,rows,omitted}=imageContext(history,m('new'),10);
  assert.deepEqual(images.map(i=>i.name),['last','new']);
  assert.equal(omitted,1);assert.equal(rows.length,2);
  assert.match(rows[0].files[0].text,/omitted/);
  assert.ok(history[0].files[0].image);
});
