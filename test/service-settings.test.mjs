import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { serverSettings } from '../service-settings.mjs';
import { sites } from '../browser-check.mjs';
import { snapshot, restore } from '../snapshot.mjs';
import { chatBackups } from '../chat-backups.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(join(tmpdir(), 'meetup-settings-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test('manual deployment preserves installed concurrency and MCP URLs unless explicitly overridden',
  { skip: process.platform !== 'darwin' }, t => {
    const file = join(fixture(t), 'test.plist');
    assert.equal(serverSettings(file, {}).MEETUP_CONCURRENCY, '2');
    const saved = { MEETUP_CONCURRENCY: '3', MEETUP_MCP_URLS: 'https://test.invalid/tools' };
    fs.writeFileSync(file, JSON.stringify({ EnvironmentVariables: { ...saved, UNRELATED: 'other' } }));
    assert.deepEqual(serverSettings(file, {}), saved);
    assert.deepEqual(serverSettings(file, { MEETUP_MCP_URLS: '' }), { ...saved, MEETUP_MCP_URLS: '' });
    assert.throws(() => serverSettings(file, { MEETUP_CONCURRENCY: '0' }), /concurrency/);
  });

test('browser origins require an owned, single-link, private file', t => {
  const file = join(fixture(t), 'origins.json');
  const service = 'https://app.invalid';
  assert.deepEqual(sites(service, file), [service]);
  fs.writeFileSync(file, '["https://test.invalid"]', { mode: 0o600 });
  assert.equal(sites(service, file).length, 2);
  fs.chmodSync(file, 0o644);
  assert.throws(() => sites(service, file), /private/);
  fs.chmodSync(file, 0o600);
  fs.symlinkSync(file, file + '.link');
  assert.throws(() => sites(service, file + '.link'), /private/);
  fs.linkSync(file, file + '.other');
  assert.throws(() => sites(service, file), /private/);
});

test('a snapshot with Finder metadata restores real chat archives and refuses unexpected payloads', t => {
  const home = fixture(t), copies = join(home, 'snapshots'), target = join(home, 'restored');
  const db = new DatabaseSync(join(home, 'meetup.sqlite'));
  db.exec("CREATE TABLE records (id TEXT PRIMARY KEY, value TEXT); INSERT INTO records VALUES('demo','{}')");
  db.close();
  const backup = chatBackups(home, '').save([{ title: 'Demo', messages: [{ by: 'user', text: 'Test' }] }]);
  fs.writeFileSync(join(home, 'chat-backups', '.DS_Store'), 'ignored');
  const copy = snapshot(home, copies);
  assert.equal(restore(copy, target), 1);
  assert.equal(chatBackups(target, '').restore(backup.id)[0].messages[0].text, 'Test');
  fs.writeFileSync(join(home, 'chat-backups', 'unexpected'), 'refuse');
  assert.throws(() => snapshot(home, copies), /Unexpected chat backup/);
  assert.equal(fs.readdirSync(copies).length, 1);
});

test('the workspace copy includes all application, frontend and test sources', async () => {
  const { readTree } = await import('../workspace.mjs');
  const root = fs.realpathSync(join(import.meta.dirname, '..'));
  const copy = readTree(root, true);
  for (const dir of ['', 'src', 'test']) {
    for (const file of fs.readdirSync(join(root, dir))) {
      if (!/\.(?:mjs|tsx?|css|html|svg)$/.test(file)) continue;
      const name = join(dir, file);
      assert.ok(copy.has(name), name + ' is missing from the workspace. Check size and path limits.');
    }
  }
  for (const name of ['server.mjs', 'build.mjs', 'src/app.tsx', 'package.json']) assert.ok(copy.has(name), name);
});
