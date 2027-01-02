import {BrowserCheck} from './BrowserCheck';
import React, { useState, useEffect, useMemo } from 'react';
type Obj = Record<string, any>;

// Parse in an inert template, reconstruct only static layout, then render with
// an opaque origin and no network. Never insert project markup in the app DOM.
function preview(text: string) {
  const tpl = document.createElement('template');
  tpl.innerHTML = text;
  const root = tpl.content;
  const stats = [
    root.querySelectorAll('h1').length + ' h1',
    root.querySelectorAll('img:not([alt])').length + ' images missing alt',
    root.querySelectorAll('a:not([href])').length + ' anchors missing href',
    root.querySelectorAll('script').length + ' scripts disabled',
  ];
  const allowed = new Set(
    'main section article details summary header footer aside nav style p div ul ol li dl dt dd br hr table thead tbody tr td th caption blockquote pre code strong em b i u small span h1 h2 h3 h4 h5 h6 a button label input select option textarea figure figcaption time'.split(
      ' ',
    ),
  );
  for (const el of root.querySelectorAll('*')) {
    if (el.namespaceURI !== 'http://www.w3.org/1999/xhtml' || !allowed.has(el.localName)) {
      el.remove();
      continue;
    }
    for (const a of Array.from(el.attributes))
      if (
        ![
          'class',
          'id',
          'style',
          'placeholder',
          'title',
          'type',
          'value',
          'colspan',
          'rowspan',
          'open',
        ].includes(a.name)
      )
        el.removeAttribute(a.name);
  }
  return {
    stats,
    doc:
      "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'\">" +
      tpl.innerHTML,
  };
}
export function Workbench({
  project,
  room,
  request,
  owner,attach,
}: {
  project: Obj;
  room: Obj;
  request: (name: string, b?: Obj) => Promise<any>;
  owner:boolean;attach: (name: string) => void;
}) {
  const [files, list] = useState<string[]>([]),
    [filter, find] = useState(''),
    [source, open] = useState<Obj>(),
    [draft, useDraft] = useState(!!room.draftId);
  const [tab, view] = useState('Files'),
    [line, command] = useState(''),
    [error, fail] = useState(''),
    [busy, lock] = useState(false),
    [output, report] = useState<Obj>(),
    [before, toggle] = useState(false);
  const scope = { key: project.workspaceKey, project: project.id, draft: draft ? room.draftId : undefined };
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
  useEffect(() => {
    open(undefined);
    toggle(false);
    void run(async () => list((await request('inventory', { blind: !draft })).files));
  }, [draft, room.draftId]);
  const text = (before ? source?.before : source?.text) || '';
  const page = useMemo(
    () => (tab === 'Preview' && source?.name.match(/\.html?$/i) ? preview(text) : null),
    [text, source, tab],
  );
  const matching = files.filter((x) => x.toLowerCase().includes(filter.toLowerCase()));
  return (
    <div className="bench">
      <div className="tabs">
        {['Files', 'Preview',...(owner&&project.write?['Browser']:[]), 'Console'].map((t) => (
          <button key={t} className={t === tab ? 'selected' : ''} onClick={() => view(t)}>
            {t}
          </button>
        ))}
      </div>
      <div className="boardHead">
        <strong>
          {project.root.startsWith('mac:') ? 'Mac' : 'Server'} / {project.title}
        </strong>
        {room.draftId && (
          <label>
            <input
              disabled={busy}
              type="checkbox"
              checked={draft}
              onChange={(e) => useDraft(e.target.checked)}
            />{' '}
            Include draft
          </label>
        )}
      </div>
      {error && (
        <p role="alert" className="warning">
          {error}
        </p>
      )}
      {tab==='Browser'? <BrowserCheck scope={scope} room={room} files={files} request={request}/>:tab === 'Console' ? (
        <>
          {!project.console ? (
            <p>
              Enable owner-approved commands in project permissions. A Mac folder must also be trusted
              locally.
            </p>
          ) : (
            <>
              <p>
                Run Node, npm or Python on a disposable copy. No network. Only the output is kept and shared
                with future participants in this chat. Stops after 90 seconds.
              </p>
              <input
                aria-label="Workspace command"
                placeholder="node --check server.mjs"
                disabled={busy}
                value={line}
                onChange={(e) => command(e.target.value)}
              />
              <button
                className="primary"
                disabled={busy || room.busy || !line.trim()}
                onClick={() =>
                  run(async () => {
                    report(undefined);
                    report(await request('console', { ...scope, line, confirm: true }));
                  })
                }
              >
                {busy ? 'Running...' : 'Run and log output'}
              </button>
              {busy && (
                <button onClick={() => request('stop', { id: 'console' }).catch((e) => fail(e.message))}>
                  Stop
                </button>
              )}
              {output && <pre>{output.text}</pre>}
            </>
          )}
          {room.messages
            .filter((m: Obj) => m.consoleResult)
            .slice(-6)
            .reverse()
            .map((m: Obj) => (
              <details key={m.id}>
                <summary>
                  {new Date(m.at).toLocaleString()} / {m.text.split('\n')[1]}
                </summary>
                <pre>{m.text}</pre>
              </details>
            ))}
        </>
      ) : (
        <>
          <input
            placeholder="Filter files"
            aria-label="Filter files"
            value={filter}
            onChange={(e) => find(e.target.value)}
          />
          <select
            size={source ? 3 : 10}
            aria-label="Source file"
            disabled={busy}
            value={source?.name || ''}
            onChange={(e) => {
              const name = e.target.value;
              run(async () => {
                open(await request('inspectSource', { ...scope, name }));
                toggle(false);
              });
            }}
          >
            <option disabled value="">
              Select a file
            </option>
            {matching.slice(0, 500).map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
          <small>
            {matching.length} {matching.length===1?'file':'files'}{matching.length > 500 ? ' / first 500 shown' : ''}
          </small>
          {source && (
            <>
              <div className="boardHead">
                <b>{source.name}</b>
                <small>{source.snapshot.slice(0, 10)}</small>
                {source.before !== source.text && (
                  <button onClick={() => toggle(!before)}>{before ? 'Show draft' : 'Show original'}</button>
                )}
                {/^[\w./-]+$/.test(source.name) && (
                  <button onClick={() => attach(source.name)}>Reference in chat</button>
                )}
              </div>
              {tab === 'Files' ? (
                <pre>{text}</pre>
              ) : page ? (
                <>
                  <small>{page.stats.join(' / ')}</small>
                  <iframe
                    sandbox=""
                    referrerPolicy="no-referrer"
                    title="Static HTML preview"
                    srcDoc={page.doc}
                  />
                  <small>
                    Static HTML and inline styles only. No navigation, scripts or external assets.
                  </small>
                </>
              ) : (
                <p>Choose an HTML file to preview.</p>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
