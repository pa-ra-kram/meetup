import React, { useEffect, useState } from 'react';

type Obj = Record<string, any>;
type Api = (action: string, body?: Obj) => Promise<any>;
const day = (value: string, next = false) => {
  if (!value) return undefined;
  const d = new Date(value + 'T00:00:00');
  if (next) d.setDate(d.getDate() + 1);
  return d.getTime();
};

export function SearchResults({ api, query, projects, author, jump, version }: {
  api: Api; query: string; projects: Obj[]; author: (by: string) => string;
  jump: (hit: Obj) => void; version: string;
}) {
  const [filters, set] = useState({ project: '*', speaker: '', from: '', to: '' });
  const [page, pageTo] = useState(0);
  const [result, show] = useState<{ hits: Obj[]; more: boolean }>();
  const [error, fail] = useState('');
  useEffect(() => pageTo(0), [query, filters]);
  useEffect(() => {
    let alive = true;
    show(undefined);
    fail('');
    const timer = window.setTimeout(() => {
      api('search', { details: true, q: query.trim(), offset: page * 40,
        project: filters.project === '*' ? undefined : filters.project,
        speaker: filters.speaker, from: day(filters.from), until: day(filters.to, true) })
        .then(value => { if (alive) show(value); })
        .catch(e => { if (alive) fail(e.message); });
    }, 180);
    return () => { alive = false; clearTimeout(timer); };
  }, [query, filters, page, version]);
  return <>
    <div className="historyFilters">
      <select aria-label="Search project" value={filters.project}
        onChange={e => set({ ...filters, project: e.target.value })}>
        <option value="*">All projects</option><option value="">No project</option>
        {projects.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
      </select>
      <select aria-label="Search speaker" value={filters.speaker}
        onChange={e => set({ ...filters, speaker: e.target.value })}>
        <option value="">All speakers</option>
        {['user','chatgpt','claude','gemini','tool'].map(id =>
          <option key={id} value={id}>{author(id)}</option>)}
      </select>
      <details><summary>Date range</summary>
        <label>From <input type="date" value={filters.from} onChange={e => set({ ...filters, from: e.target.value })}/></label>
        <label>Through <input type="date" value={filters.to} onChange={e => set({ ...filters, to: e.target.value })}/></label>
      </details>
      <small>{error || (!result ? 'Searching...' : !result.hits.length ? 'No matches.' : 'Including archived chats')}</small>
      <div>
        {page > 0 && <button onClick={() => pageTo(page - 1)}>Previous</button>}
        {result?.more && <button onClick={() => pageTo(page + 1)}>Next 40</button>}
      </div>
    </div>
    {result?.hits.map(hit => {
      const i = hit.excerpt.toLowerCase().indexOf(query.trim().toLowerCase());
      const end = i + query.trim().length;
      return <button className="historyHit" key={hit.room + '/' + hit.message} onClick={() => jump(hit)}>
        <strong>{hit.title}</strong>
        <small>{projects.find(p => p.id === hit.project)?.title || 'No project'} / {hit.speaker ? author(hit.speaker) : 'Title'} / {new Date(hit.at).toLocaleDateString()}{hit.archived && ' / Archived'}</small>
        <span>{i < 0 ? hit.excerpt : <>{hit.excerpt.slice(0,i)}<mark>{hit.excerpt.slice(i,end)}</mark>{hit.excerpt.slice(end)}</>}</span>
      </button>;
    })}
  </>;
}

export function Backups({ api, refresh }: { api: Api; refresh: () => Promise<void> }) {
  const [ids, list] = useState<string[]>([]);
  const [preview, select] = useState<Obj>();
  const [busy, wait] = useState(false);
  const [status, report] = useState('');
  async function run(action: string, id?: string) {
    wait(true);
    report('');
    select(undefined);
    try {
      if (action === 'previewChats') select({ id, ...await api(action, { id }) });
      if (action === 'backupChats' || action === 'restoreChats') {
        const data = await api(action, { id, confirm: true });
        report(action === 'backupChats' ? 'Verified backup of ' + data.chats + ' chats.' :
          'Restored ' + data.chats + ' archived copies. Originals are unchanged.');
        await refresh();
      }
      list(await api('chatBackups'));
    } catch (e) { report((e as Error).message); }
    finally { wait(false); }
  }
  useEffect(() => { void run('chatBackups'); }, []);
  return <>
    <p>Back up this profile's chats and attachments locally in Meetup's chat-backups folder. Files are compressed and unencrypted. Keep a separate copy for disk failure.</p>
    <button className="secondary" disabled={busy} onClick={() => run('backupChats')}>Back up chats now</button>
    <p role="status">{busy ? 'Working...' : status}</p>
    {preview && <>
      <p>{preview.chats} chats with {preview.messages} messages from {new Date(Number(preview.id.slice(0,13))).toLocaleString()} will be added as archived copies without project links, instructions or executable actions. Current data stays in place.</p>
      <button className="primary" disabled={busy} onClick={() => run('restoreChats', preview.id)}>Restore archived copies</button>
    </>}
    {ids.map(id => <button key={id} disabled={busy} className="row" onClick={() => run('previewChats', id)}>
      Preview {new Date(Number(id.slice(0,13))).toLocaleString()}
    </button>)}
  </>;
}
