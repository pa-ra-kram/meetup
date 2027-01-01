import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { join } from 'node:path';

export function checkout(root) {
  if (!root || !fs.existsSync(join(root, '.git'))) return;
  try {
    const lines = execFileSync(
      'git',
      [
        '-c',
        'core.fsmonitor=false',
        '--no-optional-locks',
        'status',
        '--branch',
        '--porcelain=v2',
        '--untracked-files=normal',
      ],
      {
        cwd: root,
        timeout: 3500,
        maxBuffer: 500000,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    )
      .trim()
      .split('\n');
    const value = (name) =>
      lines
        .find((l) => l.startsWith('# branch.' + name + ' '))
        ?.split(' ')
        .slice(2)
        .join(' ');
    return {
      branch: value('head'),
      head: value('oid'),
      aheadBehind: value('ab'),
      dirty: lines.some((l) => !l.startsWith('#')),
    };
  } catch {
    return { unavailable: true };
  }
}
export function projectLibrary(get, save) {
  const key = (p) => 'library/' + p.id + '/' + (p.libraryKey || p.workspaceKey || 'legacy');
  const load = (p) => get(key(p), { version: 0, entries: [] });
  const shelf = () => get('skills', []);
  function update(p, b, rooms) {
    const store = load(p);
    if (!p.workspaceKey || b.key !== p.workspaceKey || b.version !== store.version)
      throw Error('Project context changed. Refresh first.');
    let { name, text, kind } = b;
    const library = shelf();
    if (kind === 'skill') {
      const picked = library.find((s) => s.id === b.skill);
      if (b.skill && !picked) throw Error('Skill unavailable.');
      if (picked) ({ name, text } = picked);
    }
    const item = store.entries.find((e) => e.id === b.id);
    if (kind === 'retire') {
      if (!item || item.retired) throw Error('Choose an active entry.');
      item.retired = Date.now();
    } else {
      if (
        !['skill', 'memory', 'source'].includes(kind) ||
        typeof name !== 'string' ||
        !name.trim() ||
        name.length > 90 ||
        typeof text !== 'string' ||
        !text.trim() ||
        text.length > 8000
      )
        throw Error('Use a name up to 90 characters and instructions or context up to 8,000 characters.');
      if (b.id && (!item || item.retired)) throw Error('Choose an active entry.');
      const active = store.entries.filter((e) => !e.retired && e !== item);
      if (
        active.length >= 40 ||
        store.entries.length >= 300 ||
        active.reduce((n, e) => n + e.text.length, 0) + text.length > 48000
      )
        throw Error('Context library full. Retire unused items first.');
      if (active.some((e) => e.name.toLowerCase() === name.trim().toLowerCase()))
        throw Error('Name already in use. Supersede the old entry.');
      const entry = {
        name: name.trim(),
        kind,
        text: text.trim(),
        id: randomUUID(),
        at: Date.now(),
        supersedes: item?.id,
      };
      if (kind === 'source') {
        const room = rooms.find((r) => r.id === b.source && r.project === p.id);
        const message = room?.messages.find((m) => m.id === b.message);
        if (!message || !message.text.includes(text))
          throw Error('Review an exact excerpt from this project.');
        entry.source = { room: room.id, title: room.title, message: message.id, by: message.by };
      }
      if (kind === 'skill' && !b.skill) {
        if (library.length >= 150) throw Error('Profile skill library is full.');
        library.push({ name: entry.name, text: entry.text, id: entry.id, at: entry.at });
        save('skills', library);
      }
      if (item) item.retired = entry.at;
      store.entries.push(entry);
    }
    store.version++;
    save(key(p), store);
  }
  function context(p, current) {
    if (!p?.workspaceKey) return [];
    const words = new Set((current.text || '').toLowerCase().match(/[\p{L}\d_-]{4,}/gu) || []);
    return load(p)
      .entries.filter((e) => !e.retired && (e.kind === 'skill' || (!current.independent && !current.blind)))
      .map((e) => ({
        ...e,
        rank: [...words].filter((w) => (e.name + ' ' + e.text).toLowerCase().includes(w)).length,
      }))
      .filter(
        (e) =>
          e.kind === 'skill' ||
          e.rank ||
          !words.size ||
          /catch up|where (are|were) we|resume|handoff|what.*next/i.test(current.text),
      )
      .sort((a, b) => b.rank - a.rank || b.at - a.at)
      .filter((e, i, all) => e.kind === 'skill' || all.filter((a) => a.kind !== 'skill').indexOf(e) < 5)
      .map(({ id, kind, name, text, source }) => ({ id, kind, name, text, source }));
  }
  return { load, shelf, update, context };
}
