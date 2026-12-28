import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { historyIndex } from '../history.mjs';

test('message index preserves literal search, archive scope, edits, branches and profile boundaries', () => {
  const db = new DatabaseSync(':memory:');
  const first = historyIndex(db, '');
  const second = historyIndex(db, 'profile/b/');
  const r = { id: 'a', title: 'Workshop', project: 'p', archived: true,
    messages: [{ id: 'same', by: 'user', at: 43, text: 'Find "fix" in src/app.tsx OR * today' }] };
  const branch = { ...structuredClone(r), id: 'b', project: 'elsewhere' };
  const rooms = [r, branch];
  const save = room => first.persist(room, () => {});
  rooms.forEach(save);
  second.persist({ ...r, title: 'Private', messages: [] }, () => {});
  assert.equal(first.search(rooms, { q: 'private' }).length, 0);
  assert.equal(second.search(rooms, { q: 'find' }).length, 0);
  for (const q of ['"fix"', 'RC/APP.', 'OR *', 'ix', '*', 'Workshop'])
    assert.equal(first.search(rooms, { q }).length, 2, q);
  const hits = first.search(rooms, { q: 'fix', project: 'p', speaker: 'user', from: 43, until: 44 });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].message, 'same');
  assert.equal(hits[0].archived, true);
  assert.equal(first.search(rooms, { q: 'fix', until: 43 }).length, 0);
  assert.equal(first.search(rooms, { q: 'fix', speaker: 'gemini' }).length, 0);
  r.messages[0].text = 'replaced';
  r.title = 'renamed';
  assert.throws(() => first.persist(r, () => { throw Error('abort'); }), /abort/);
  assert.equal(first.search(rooms, { q: 'fix' }).length, 2);
  save(r);
  assert.equal(first.search(rooms, { q: 'fix' }).length, 1);
  assert.equal(first.search(rooms, { q: 'Workshop' }).length, 1);
  r.messages = [];
  historyIndex(db, '').persist(r, () => {});
  assert.equal(first.search(rooms, { q: 'replaced' }).length, 0);
  db.close();
});

import fs from 'node:fs';
import { basename, dirname } from 'node:path';
import { chatBackups } from '../chat-backups.mjs';

test('backup validates bytes and profile, restores transcript copies without actions', t => {
  const files = new Map();
  t.mock.method(fs, 'mkdirSync', () => {});
  t.mock.method(fs, 'existsSync', () => true);
  t.mock.method(fs, 'readdirSync', dir => [...files.keys()].filter(path => dirname(path) === dir)
    .map(path => ({ name: basename(path), isFile: () => true })));
  t.mock.method(fs, 'writeFileSync', (path, bytes) => files.set(path, bytes));
  t.mock.method(fs, 'readFileSync', path => files.get(path));
  const a = chatBackups('example', 'a');
  const b = chatBackups('example', 'b');
  const backup = a.save([{ id: 'room', project: 'p', title: 'Test', messages: [
    { by: 'user', text: 'old', targets: ['claude'], files: [{ name: 'x', text: 'hello' }] },
    { by: 'claude', text: 'reply', request: { tool: 'files.write' } },
  ] }]);
  assert.deepEqual(a.preview(backup.id), { chats: 1, messages: 2 });
  assert.throws(() => b.restore(backup.id), /unavailable/);
  const [r] = a.restore(backup.id);
  assert.equal(r.archived, true);
  assert.equal(r.project, '');
  assert.equal(r.messages[0].files[0].text, 'hello');
  assert.equal(r.messages[0].targets, undefined);
  assert.equal(r.messages[1].request, undefined);
  files.values().next().value[0] ^= 1;
  assert.throws(() => a.restore(backup.id), /integrity/);
});

test('paging returns distinct recent message IDs even with equal timestamps', () => {
  const db = new DatabaseSync(':memory:');
  const index = historyIndex(db, 'profile/test/');
  const r = { id: 'room', project: 'project', title: 'needle', messages:
    Array.from({ length: 48 }, (_, i) => ({ id: String(i), text: 'needle', by: 'user', at: 10 })) };
  index.persist(r, () => {});
  const filters = { q: 'needle', messagesOnly: true };
  const first = index.search([r], filters);
  const next = index.search([r], { ...filters, offset: 40 });
  assert.equal(first.length, 40);
  assert.equal(next.length, 8);
  assert.equal(new Set([...first,...next].map(h => h.message)).size, 48);
  assert.equal(index.search([r], { ...filters, q: '' }, 10).length, 10);
  db.close();
});
