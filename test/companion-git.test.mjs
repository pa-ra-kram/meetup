import test from 'node:test';
import assert from 'node:assert/strict';
import { githubRepo, parseStatus, validateSync, selection, pushReviewed } from '../companion-git.mjs';

const head = 'a'.repeat(40);
const base = { head, branch: 'main', upstream: 'origin/main', target: 'b'.repeat(40),
  repository: 'test/demo', ahead: 0, behind: 1 };

test('status counts changes without treating rename paths as records or returning paths', () => {
  const status = parseStatus([
    '# branch.oid ' + head, '# branch.head main', '# branch.upstream origin/main', '# branch.ab +2 -3',
    '1 MM private', '2 R. renamed', '? old name', 'u UU conflict', '? file\nname', '',
  ].join('\0'));
  assert.deepEqual(status, { head, branch: 'main', upstream: 'origin/main', ahead: 2, behind: 3,
    staged: 2, unstaged: 1, conflicts: 1, untracked: 1 });
});

test('detached, unborn and missing upstream tips have no assumed divergence', () => {
  for (const branch of ['(detached)', 'main']) {
    const status = parseStatus('# branch.oid ' + (branch === 'main' ? '(initial)' : head) +
      '\0# branch.head ' + branch + '\0');
    assert.equal(status.branch, branch);
    assert.equal(status.head, branch === 'main' ? null : head);
    assert.equal(status.upstream, undefined);
    assert.equal(status.behind, null);
  }
  const gone = parseStatus('# branch.oid ' + head + '\0# branch.head main\0# branch.upstream origin/main\0');
  assert.equal(gone.ahead, null);
  assert.equal(gone.behind, null);
});

test('only pinned GitHub repository names and matching approvals qualify', () => {
  assert.ok(githubRepo('owner/repo-1'));
  for (const name of ['owner/../repo', 'https://github.com/user/repo', 'user@host/path', 'owner/', undefined])
    assert.equal(githubRepo(name), false);
  for (const op of ['gitFetch', 'gitAdvance']) {
    validateSync(op, base, base);
    for (const key of ['branch', 'head', 'target', 'upstream', 'repository'])
      assert.throws(() => validateSync(op, base, { ...base, [key]: 'changed' }), /changed/);
    assert.throws(() => validateSync(op, {}, {}), /changed/);
  }
});

test('fast-forward requires a clean idle branch strictly behind its upstream', () => {
  for (const delta of [{ staged: 1 }, { unstaged: 1 }, { untracked: 1 }, { conflicts: 1 },
    { ahead: 1 }, { behind: 0 }, { behind: null }, { inProgress: true }]) {
    const status = { ...base, ...delta };
    assert.throws(() => validateSync('gitAdvance', status, status), /clean/);
    validateSync('gitFetch', status, status);
  }
});

test('publication has independent permissions and refuses busy, stale or unrelated history', () => {
  const synced = { ...base, publish: true, behind: 0, target: head };
  for (const op of ['gitFiles', 'gitPreview', 'gitCommit', 'gitPush']) {
    const current = op === 'gitPush' ? { ...synced, target: base.target, ahead: 1 } : synced;
    validateSync(op, current, current);
    for (const delta of [{ publish: false }, { staged: 1 }, { conflicts: 1 }, { inProgress: true },
      { behind: 1 }, { ahead: 2 }, { ahead: op === 'gitPush' ? 0 : 1 }])
      assert.throws(() => validateSync(op, { ...current, ...delta }, current), /Publication/);
    assert.throws(() => validateSync(op, current, { ...current, head: 'changed' }), /changed/);
  }
});

test('approval binds subject and literal eligible paths', () => {
  const paths = new Set(['a', 'b']);
  const key = selection(['a'], paths, 'Fix');
  assert.notEqual(key, selection(['b'], paths, 'Fix'));
  assert.notEqual(key, selection(['a'], paths, 'Fix 2'));
  for (const files of [[], ['a', 'a'], ['.env'], ['../private'], ['*'], ['a', 'secret']])
    assert.throws(() => selection(files, paths, 'Fix'));
  for (const subject of ['', ' ', 'Fix\nTrailer', 'x'.repeat(121), 'Co-Authored-By: example'])
    assert.throws(() => selection(['a'], paths, subject));
});

test('simulated push checks the old tip, sends one exact commit and verifies the remote', async () => {
  const ref = 'refs/heads/main';
  const calls = [];
  let tip = head;
  const git = async (...params) => {
    calls.push(params);
    if (params[0] === 'ls-remote') return tip + '\t' + ref;
  };
  await assert.rejects(pushReviewed(git, assert.fail, base), /branch changed/);
  assert.equal(calls.length, 1);
  tip = base.target;
  await assert.rejects(pushReviewed(git, async () => {}, base), /unverified/);
  calls.length = 0;
  await pushReviewed(git, async () => { tip = head; }, base);
  const query = ['ls-remote', '--exit-code', '--refs', 'origin', ref];
  assert.deepEqual(calls, [query, ['push', '--no-follow-tags', '--recurse-submodules=no', 'origin', head + ':' + ref], query]);
});
