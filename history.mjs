// The room records remain authoritative. Reconcile on open so older installs
// and restored databases can populate the index without a destructive migration.
export function historyIndex(db, owner) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_entries (
      owner TEXT NOT NULL, room TEXT NOT NULL, message TEXT NOT NULL,
      speaker TEXT NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL,
      UNIQUE(owner, room, message)
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS chat_terms USING fts5(
      body, content='chat_entries', content_rowid='rowid', tokenize='trigram'
    );
    CREATE TRIGGER IF NOT EXISTS chat_insert AFTER INSERT ON chat_entries BEGIN
      INSERT INTO chat_terms(rowid,body) VALUES(new.rowid,new.body);
    END;
    CREATE TRIGGER IF NOT EXISTS chat_remove AFTER DELETE ON chat_entries BEGIN
      INSERT INTO chat_terms(chat_terms,rowid,body) VALUES('delete',old.rowid,old.body);
    END;
  `);
  const existing = db.prepare('SELECT message,speaker,at,body FROM chat_entries WHERE owner=? AND room=?');
  const remove = db.prepare('DELETE FROM chat_entries WHERE owner=? AND room=? AND message=?');
  const add = db.prepare('INSERT INTO chat_entries VALUES (?,?,?,?,?,?)');
  const cache = new Map();
  function persist(r, write) {
    const prev = cache.get(r.id) ?? new Map(existing.all(owner, r.id).map(x => [x.message, x]));
    const next = new Map([['', { speaker: '', at: r.updated || 0, body: r.title }]]);
    for (const m of r.messages)
      next.set(m.id, { speaker: m.by, at: m.at || 0, body: m.text || '' });
    db.exec('SAVEPOINT save_chat');
    try {
      write();
      for (const id of prev.keys()) if (!next.has(id)) remove.run(owner, r.id, id);
      for (const [id, x] of next) {
        const old = prev.get(id);
        if (old?.body === x.body && old.speaker === x.speaker && old.at === x.at) continue;
        if (old) remove.run(owner, r.id, id);
        add.run(owner, r.id, id, x.speaker, x.at, x.body);
      }
      db.exec('RELEASE save_chat');
      cache.set(r.id, next);
    } catch (e) {
      db.exec('ROLLBACK TO save_chat; RELEASE save_chat');
      throw e;
    }
  }
  function search(rooms, b, limit = 40) {
    const q = String(b.q ?? '').trim();
    if (q.length > 200 || q.includes('\0')) throw Error('Use up to 200 search characters.');
    const allowed = new Map(rooms.filter(r => b.project === undefined || r.project === b.project)
      .map(r => [r.id, r]));
    const args = [owner, JSON.stringify([...allowed.keys()])];
    const where = ['owner=?', 'room IN (SELECT value FROM json_each(?))'];
    if (b.messagesOnly) where.push("message <> ''");
    if (b.speaker) {
      where.push('speaker=?');
      args.push(String(b.speaker));
    }
    for (const [key, op] of [['from', '>='], ['until', '<']]) {
      if (Number.isSafeInteger(b[key])) {
        where.push('at ' + op + ' ?');
        args.push(b[key]);
      }
    }
    // Quoted trigram phrases preserve literal paths, punctuation and partial words.
    if ([...q].length >= 3) {
      where.push('rowid IN (SELECT rowid FROM chat_terms WHERE chat_terms MATCH ?)');
      args.push('"' + q.replaceAll('"', '""') + '"');
    } else if (q) {
      where.push('instr(lower(body),lower(?))>0');
      args.push(q);
    }
    const offset = Number.isSafeInteger(b.offset) && b.offset > 0 ? b.offset : 0;
    const rows = db.prepare(`SELECT room,message,speaker,at,body FROM chat_entries
      WHERE ${where.join(' AND ')} ORDER BY at DESC,rowid DESC LIMIT ? OFFSET ?`)
      .all(...args, limit, offset);
    return rows.map(({ body, ...x }) => {
      const r = allowed.get(x.room);
      const pos = Math.max(0, body.toLowerCase().indexOf(q.toLowerCase()) - 70);
      return { ...x, title: r.title, project: r.project, archived: !!r.archived,
        excerpt: (pos ? '...' : '') + body.slice(pos, pos + 320) + (body.length > pos + 320 ? '...' : '') };
    });
  }
  return { persist, search };
}
