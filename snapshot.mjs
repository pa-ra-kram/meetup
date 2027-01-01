// Consistent full application data snapshots. Unlike stage-migration these
// contain live credentials. Only export to a private, protected destination.
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { join, resolve } from 'node:path';

function integrity(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw Error('Corrupt snapshot');
    const { n } = db.prepare('SELECT count(*) n FROM records').get();
    if (!n) throw Error('No records');
    return n;
  } finally {
    db.close();
  }
}
function payload(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1) throw Error('Unexpected snapshot file');
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}
const snapshotPath = /^(meetup\.sqlite|release\.json|chat-backups\/[a-f0-9]{64}\/\d{13}-[a-f0-9]{64}\.json\.gz)$/;
export function restore(source, target) {
  const { files, count } = JSON.parse(fs.readFileSync(join(source, 'snapshot.json'), 'utf8'));
  if (!Object.hasOwn(files, 'meetup.sqlite')) throw Error('Missing database');
  fs.mkdirSync(target, { mode: 0o700 });
  for (const [name, hash] of Object.entries(files)) {
    if (!snapshotPath.test(name)) throw Error('Invalid snapshot path');
    const from = join(source, name),
      to = join(target, name);
    if (payload(from) !== hash) throw Error('Checksum mismatch');
    fs.mkdirSync(join(to, '..'), { recursive: true, mode: 0o700 });
    fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
    if (payload(to) !== hash) throw Error('Restore checksum mismatch');
  }
  if (integrity(join(target, 'meetup.sqlite')) !== count) throw Error('Missing records');
  return count;
}
export function snapshot(source, root) {
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const st = fs.lstatSync(root);
  if (!st.isDirectory() || st.uid !== process.getuid() || st.mode & 0o077)
    throw Error('Use a private backup directory');
  const id = new Date().toISOString().replaceAll(':', '-') + '-' + randomUUID();
  const tmp = join(root, '.partial-' + id),
    dest = join(root, id);
  fs.mkdirSync(tmp, { mode: 0o700 });
  try {
    return writeSnapshot(source, tmp, dest);
  } catch (error) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw error;
  }
}
function writeSnapshot(source, tmp, dest) {
  const db = new DatabaseSync(join(source, 'meetup.sqlite'), { readOnly: true });
  try {
    db.prepare('VACUUM INTO ?').run(join(tmp, 'meetup.sqlite'));
  } finally {
    db.close();
  }
  const count = integrity(join(tmp, 'meetup.sqlite'));
  const files = { 'meetup.sqlite': payload(join(tmp, 'meetup.sqlite')) };
  function copy(name) {
    const from = join(source, name);
    if (fs.lstatSync(from).isDirectory() && /^chat-backups(?:\/[a-f0-9]{64})?$/.test(name)) {
      fs.mkdirSync(join(tmp, name), { mode: 0o700 });
      for (const file of fs.readdirSync(from)) {
        if (file !== '.DS_Store') copy(join(name, file));
      }
      return;
    }
    if (!snapshotPath.test(name)) throw Error('Unexpected chat backup path');
    const hash = payload(from);
    fs.copyFileSync(from, join(tmp, name), fs.constants.COPYFILE_EXCL);
    if (payload(join(tmp, name)) !== hash) throw Error('Source changed during snapshot');
    files[name] = hash;
  }
  for (const name of ['chat-backups', 'release.json']) if (fs.existsSync(join(source, name))) copy(name);
  fs.writeFileSync(join(tmp, 'snapshot.json'), JSON.stringify({ files, count }), { mode: 0o600 });
  fs.renameSync(tmp, dest);
  return dest;
}
if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  process.umask(0o077);
  const [mode, source, target] = process.argv.slice(2);
  if (mode === 'save') console.log(snapshot(source, target));
  else if (mode === 'restore') console.log('Restored records', restore(source, target));
  else throw Error('Expected save HOME PRIVATE_DIRECTORY or restore SNAPSHOT NEW_DIRECTORY');
}
