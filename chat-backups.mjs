import fs from 'node:fs';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const counts = rooms => ({ chats: rooms.length, messages: rooms.reduce((n,r) => n + r.messages.length, 0) });

// Only locally created profile archives. Never accept a client-supplied path.
export function chatBackups(data, owner) {
  const dir = join(data, 'chat-backups', digest(owner));
  function list() {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter(f => f.isFile() && /^\d{13}-[a-f0-9]{64}\.json\.gz$/.test(f.name))
      .map(f => f.name).sort().reverse();
  }
  function read(id) {
    if (!list().includes(id)) throw Error('Backup unavailable.');
    const bytes = fs.readFileSync(join(dir, id));
    if (digest(bytes) !== id.slice(14, 78)) throw Error('Backup failed integrity verification.');
    const archive = JSON.parse(gunzipSync(bytes).toString());
    if (archive.owner !== owner || archive.version !== 1) throw Error('Wrong profile or backup format.');
    return archive.rooms;
  }
  function save(rooms) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const bytes = gzipSync(JSON.stringify({ version: 1, owner, rooms }));
    const id = Date.now() + '-' + digest(bytes) + '.json.gz';
    fs.writeFileSync(join(dir, id), bytes, { flag: 'wx', mode: 0o600 });
    return { id, ...counts(read(id)) };
  }
  function restore(id) {
    // Restore transcripts only. Never revive project permissions, tool calls,
    // active proposals, decisions, routing targets or provider sessions.
    return read(id).map(r => ({
      id: randomUUID(), title: 'Restored - ' + r.title, project: '', archived: true,
      updated: Date.now(), rules: '', messages: r.messages.map(({ by, at, text, files, quote, status }) =>
        ({ id: randomUUID(), by, at, text, files, quote, status, historical: true })),
    }));
  }
  return { list, save, preview: id => counts(read(id)), restore };
}
