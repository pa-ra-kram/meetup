import { DatabaseSync } from 'node:sqlite';
import { stageRecords } from '../stage-migration.mjs';
import { historyIndex } from '../history.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

test('staging keeps profile history and checkpoints without transferring host access', () => {
  const source = new DatabaseSync(':memory:');
  const copy = new DatabaseSync(':memory:');
  source.exec('CREATE TABLE records (id TEXT PRIMARY KEY, value TEXT NOT NULL)');
  const put = source.prepare('INSERT INTO records VALUES (?,?)');
  const get = (db, id) => JSON.parse(db.prepare('SELECT value FROM records WHERE id=?').get(id).value);
  for (const prefix of ['', 'profile/b/']) {
    const save = (name, value) => put.run(prefix + name, JSON.stringify(value));
    save('settings', { name: prefix, memory: 'keep' });
    save('projects', [{ id: 'p', root: '/old', workspaceKey: 'old', write: true,
      permission: 'trusted', connections: ['x'], tasks: ['keep'] }]);
    save('connections', [{ token: 'private' }]);
    save('sessions/r', { claude: 'old' });
    save('patch/m', { changes: ['keep'] });
    save('room/r', { id: 'r', title: 'Title', draftId: 'm', messages: [
      { id: 'm', by: 'user', text: 'preserved', request: { tool: 'old' }, patch: { state: 'pending' } },
    ] });
  }
  const result = stageRecords(source, copy);
  assert.equal(result.chats, 2);
  assert.equal(result.checkpoints, 2);
  for (const prefix of ['', 'profile/b/']) {
    const read = name => get(copy, prefix + name);
    assert.equal(get(source, prefix + 'projects')[0].permission, 'trusted');
    assert.equal(read('projects')[0].root, '');
    assert.equal(read('projects')[0].write, false);
    assert.deepEqual(read('projects')[0].tasks, ['keep']);
    assert.deepEqual(read('connections'), []);
    assert.deepEqual(read('sessions/r'), {});
    assert.equal(read('settings').memory, 'keep');
    assert.deepEqual(read('patch/m').changes, ['keep']);
    const r = read('room/r');
    assert.equal(r.draftId, undefined);
    assert.equal(r.messages[0].request, undefined);
    assert.equal(r.messages[0].patch.state, 'archived');
    assert.equal(r.messages[0].patch.migrated, true);
    const index = historyIndex(copy, prefix);
    index.persist(r, () => {});
    assert.equal(index.search([r], { q: 'preserved' }).length, 1);
  }
  assert.throws(() => stageRecords(source, copy), /already exists/);
  source.close();
  copy.close();
});

test('staging rejects incomplete work and rolls back its output', () => {
  const source = new DatabaseSync(':memory:');
  const copy = new DatabaseSync(':memory:');
  source.exec('CREATE TABLE records (id TEXT PRIMARY KEY, value TEXT NOT NULL)');
  source.prepare('INSERT INTO records VALUES (?,?)').run('room/r', JSON.stringify({
    messages: [{ status: 'running' }],
  }));
  assert.throws(() => stageRecords(source, copy), /Unfinished/);
  assert.equal(copy.prepare('SELECT count(*) n FROM sqlite_master').get().n, 0);
  source.close();
  copy.close();
});

import {snapshot,restore} from '../snapshot.mjs';
import fs from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
test('snapshot includes committed WAL records, refuses overwrite and detects damage', t=>{
  const root=fs.mkdtempSync(join(tmpdir(),'meetup-restore-'));
  const db=new DatabaseSync(join(root,'meetup.sqlite'));
  t.after(()=>{db.close();fs.rmSync(root,{recursive:true,force:true})});
  db.exec("PRAGMA journal_mode=WAL;CREATE TABLE records(id TEXT PRIMARY KEY,value TEXT);INSERT INTO records VALUES ('settings','{}')");
  const backup=snapshot(root,join(root,'exports'));
  db.exec("INSERT INTO records VALUES ('projects','[]')");
  const to=join(root,'restore');
  assert.equal(restore(backup,to),1);
  assert.throws(()=>restore(backup,to), /EEXIST/);
  fs.appendFileSync(join(backup,'meetup.sqlite'),'damage');
  assert.throws(()=>restore(backup,join(root,'bad')),/Checksum/);
});
