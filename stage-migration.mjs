// Offline only. Run with Meetup idle and stopped. The output contains private
// conversations and source history and must travel over a secure channel.
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

function portableRecord(id, value, counts) {
  const name = id.replace(/^profile\/[^/]+\//, '');
  if (name === 'providerHealth' || name.startsWith('sessions/')) return '{}';
  if (name === 'connections') {
    counts.connectionsToReconnect += JSON.parse(value).length;
    return '[]';
  }
  if (name === 'projects') {
    const projects = JSON.parse(value);
    counts.projects += projects.length;
    for (const p of projects) {
      delete p.workspaceKey;
      Object.assign(p, { root: '', permission: 'read', write: false,
        connections: [], autoCheck: false, autoRepair: false });
    }
    return JSON.stringify(projects);
  }
  if (name.startsWith('patch/')) counts.checkpoints++;
  if (!name.startsWith('room/')) return value;
  const room = JSON.parse(value);
  counts.chats++;
  counts.messages += room.messages.length;
  delete room.draftId;
  for (const message of room.messages) {
    if (['running', 'pending'].includes(message.status) || message.patch?.state === 'applying')
      throw Error('Unfinished work. Finish or recover active turns on the source first.');
    if (message.patch) {
      message.patch.migrated = true;
      if (['pending', 'applied'].includes(message.patch.state)) message.patch.state = 'archived';
    }
    if (message.request && !message.executed) {
      message.historical = true;
      delete message.request;
      delete message.historyRequest;
    }
  }
  return JSON.stringify(room);
}

export function stageRecords(source, target) {
  const counts = { records: 0, chats: 0, messages: 0, projects: 0, checkpoints: 0, connectionsToReconnect: 0 };
  source.exec('BEGIN');
  try {
    if (source.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok')
      throw Error('Source integrity check failed.');
    target.exec('BEGIN; CREATE TABLE records (id TEXT PRIMARY KEY, value TEXT NOT NULL)');
    const put = target.prepare('INSERT INTO records VALUES (?, ?)');
    const read = target.prepare('SELECT value FROM records WHERE id=?');
    for (const { id, value } of source.prepare('SELECT id,value FROM records').iterate()) {
      const staged = portableRecord(id, value, counts);
      put.run(id, staged);
      if (read.get(id).value !== staged) throw Error('Record verification failed.');
      counts.records++;
    }
    if (!counts.records || target.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok')
      throw Error('Empty or invalid staged database.');
    target.exec('COMMIT');
    return counts;
  } finally {
    if (target.isTransaction) target.exec('ROLLBACK');
    source.exec('ROLLBACK');
  }
}

function stage(sourceHome, destination) {
  if (!sourceHome || !destination) throw Error('Usage: node stage-migration.mjs SOURCE_HOME NEW_DIRECTORY');
  process.umask(0o077);
  const source = new DatabaseSync(join(sourceHome, 'meetup.sqlite'), { readOnly: true });
  try {
    fs.mkdirSync(destination, { mode: 0o700 });
    const dbPath = join(destination, 'meetup.sqlite');
    const target = new DatabaseSync(dbPath);
    let counts;
    try { counts = stageRecords(source, target); }
    finally { target.close(); }
    counts.archives = 0;
    const archives = join(sourceHome, 'chat-backups');
    const archiveStat = fs.lstatSync(archives, { throwIfNoEntry: false });
    if (archiveStat && !archiveStat.isDirectory()) throw Error('Unexpected backup directory.');
    if (archiveStat) {
      for (const owner of fs.readdirSync(archives, { withFileTypes: true })) {
        if (!owner.isDirectory() || !/^[a-f0-9]{64}$/.test(owner.name)) throw Error('Unexpected archive folder.');
        const from = join(archives, owner.name);
        const to = join(destination, 'chat-backups', owner.name);
        fs.mkdirSync(to, { recursive: true });
        for (const file of fs.readdirSync(from, { withFileTypes: true })) {
          const hash = /^\d{13}-([a-f0-9]{64})\.json\.gz$/.exec(file.name)?.[1];
          if (!file.isFile() || !hash) throw Error('Unexpected archive file.');
          const out = join(to, file.name);
          fs.copyFileSync(join(from, file.name), out, fs.constants.COPYFILE_EXCL);
          if (createHash('sha256').update(fs.readFileSync(out)).digest('hex') !== hash)
            throw Error('Archive verification failed.');
          counts.archives++;
        }
      }
    }
    fs.writeFileSync(join(destination, 'migration-complete.json'), JSON.stringify(counts), { flag: 'wx' });
    console.log(counts);
  } finally { source.close(); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  stage(process.argv[2], process.argv[3]);
