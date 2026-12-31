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
