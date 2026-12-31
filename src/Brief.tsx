import { Handoff } from './Handoff';
import React, { useState, useEffect } from 'react';
type Obj = Record<string, any>;
export function Brief({
  project,
  request,
  select,
}: {
  project: Obj;
  request: (op: string, b?: Obj) => Promise<any>;
  select: (id: string) => void;
}) {
  const [data, set] = useState<Obj>(),
    [error, fail] = useState(''),
    [form, edit] = useState<Obj>({ kind: 'memory' }),
    [busy, lock] = useState(false),
    [hits, show] = useState<Obj[]>([]),
    [q, search] = useState('');
  async function run(fn: () => Promise<void>) {
    lock(true);
    fail('');
    try {
      await fn();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      lock(false);
    }
  }
  async function load() {
    set(await request('brief'));
  }
  useEffect(() => {
    void run(load);
  }, []);
  const save = (value: Obj) =>
    run(async () => {
      await request('knowledge', { ...value, version: data?.version, key: data?.key });
      edit({ kind: 'memory' });
      show([]);
      await load();
    });
  const git = data?.checkout;
  return (
    <div className="brief">
      <div className="boardHead">
        <strong>{project.title}</strong>
        <button className="secondary" disabled={busy} onClick={() => run(load)}>
          Refresh
        </button>
      </div>
      {error && (
        <p className="warning" role="alert">
          {error}
        </p>
      )}
      {data && (
        <>
          <p>
            {project.root?.startsWith('mac:') ? 'Mac' : 'Server'} / {project.permission} /{' '}
            {git?.head
              ? [git.branch, git.head.slice(0, 10), git.dirty ? 'modified' : 'clean', git.aheadBehind]
                  .filter(Boolean)
                  .join(' / ')
              : git?.unavailable
                ? 'Checkout unavailable'
                : 'No Git revision'}
          </p>
          <small>Working tree and local tracking refs only. No remote fetch.</small>
          <details>
            <summary>Project memory, tasks and decisions</summary>
            <p>{project.memory || 'No project memory yet.'}</p>
            {project.tasks?.map((t: Obj) => (
              <p key={t.id}>
                {t.id} / {t.status} / {t.title}
              </p>
            ))}
            {project.decisions?.map((d: Obj) => (
              <p key={d.id}>{d.text}</p>
            ))}
          </details>
          <details className="runInbox">
            <summary>Recent work</summary>
            {data.recent.map((r: Obj) => (
              <button key={r.id} onClick={() => select(r.id)}>
                <span>
                  {r.title}
                  <small>{new Date(r.updated).toLocaleString()}</small>
                </span>
                <b>{r.work?.stage}</b>
              </button>
            ))}
          </details>
          <Handoff request={request} />
          <h3>Shared context</h3>
          <p>
            Skills apply to every participant in this project. Relevant notes and approved excerpts are
            retrieved by keyword, up to five per turn. No history omits notes and excerpts. Retired entries
            stay here for audit.
          </p>
          {data.entries.map((e: Obj) => (
            <details key={e.id}>
              <summary>
                {e.retired ? 'Retired / ' : ''}
                {e.name} / {e.kind}
              </summary>
              <small>
                {new Date(e.at).toLocaleString()} / {e.id.slice(0, 8)}
              </small>
              {e.source && (
                <p>
                  {e.source.title} / {e.source.by} / {e.source.message}
                </p>
              )}
              <pre>{e.text}</pre>
              {!e.retired && (
                <>
                  {e.kind !== 'source' && (
                    <button
                      disabled={busy}
                      onClick={() => edit({ id: e.id, kind: e.kind, name: e.name, text: e.text })}
                    >
                      Revise
                    </button>
                  )}
                  <button disabled={busy} onClick={() => save({ kind: 'retire', id: e.id })}>
                    Retire
                  </button>
                </>
              )}
            </details>
          ))}
          {!data.key ? (
            <p>Save a project permission before sharing context.</p>
          ) : (
            <>
              <h3>{form.id ? 'Supersede entry' : 'Add to project'}</h3>
              <select
                aria-label="Context type"
                value={form.kind}
                onChange={(e) => {
                  edit({ kind: e.target.value });
                  show([]);
                }}
              >
                <option value="memory">Context note</option>
                <option value="skill">Reusable skill</option>
                <option value="source">Excerpt from project history</option>
              </select>
              {form.kind === 'skill' && (
                <>
                  <p>
                    Saved in this profile for reuse. Instructions only. Review imported text before sharing
                    it.
                  </p>
                  <select
                    aria-label="Skill library"
                    value={form.skill || ''}
                    onChange={(e) => {
                      const s = data.skills.find((v: Obj) => v.id === e.target.value);
                      edit({ kind: 'skill', skill: s?.id, name: s?.name, text: s?.text });
                    }}
                  >
                    <option value="">Write or import instructions</option>
                    {[...data.skills].reverse().map((v: Obj) => (
                      <option key={v.id} value={v.id}>
                        {v.name} / {new Date(v.at).toLocaleString()}
                      </option>
                    ))}
                  </select>
                  <input
                    type="file"
                    aria-label="Import skill"
                    accept=".md,.txt"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f)
                        run(async () => {
                          if (f.size > 32000) throw Error('Use a smaller instruction file.');
                          edit({ kind: 'skill', name: f.name, text: await f.text() });
                        });
                    }}
                  />
                </>
              )}
              {form.kind === 'source' && (
                <>
                  <input
                    placeholder="Search other project chats"
                    aria-label="Find excerpt"
                    value={q}
                    onChange={(e) => search(e.target.value)}
                  />
                  <button
                    disabled={busy}
                    onClick={() =>
                      run(async () =>
                        show(
                          (
                            await request('search', {
                              q,
                              details: true,
                              project: project.id,
                              messagesOnly: true,
                            })
                          ).hits.slice(0, 10),
                        ),
                      )
                    }
                  >
                    Find messages
                  </button>
                  {hits.map((h) => (
                    <button
                      className="excerpt"
                      key={h.message}
                      onClick={() => {
                        edit({
                          kind: 'source',
                          source: h.room,
                          message: h.message,
                          name: h.title.slice(0, 90),
                          text: h.excerpt.replace(/^\.\.\.|\.\.\.$/g, ''),
                        });
                        show([]);
                      }}
                    >
                      {h.title} / {h.speaker} / {h.excerpt}
                    </button>
                  ))}
                </>
              )}
              <input
                aria-label="Entry name"
                placeholder="Name"
                value={form.name || ''}
                onChange={(e) => edit({ ...form, skill: undefined, name: e.target.value })}
              />
              <textarea
                aria-label="Shared text"
                rows={6}
                value={form.text || ''}
                placeholder="Text all participants may receive"
                onChange={(e) => edit({ ...form, skill: undefined, text: e.target.value })}
              />
              <div className="boardHead">
                <small>{form.text?.length || 0} / 8000</small>
                <button
                  disabled={busy || !form.name?.trim() || !form.text?.trim() || form.text.length > 8000}
                  className="primary"
                  onClick={() => save(form)}
                >
                  Share with project
                </button>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
