import React, { useState, useEffect } from 'react';
type Obj = Record<string, any>;
export function BrowserCheck({
  scope,
  room,
  files,
  request,
}: {
  scope: Obj;
  room: Obj;
  files: string[];
  request: (op: string, b?: Obj) => Promise<any>;
}) {
  const [plan, set] = useState<Obj>(
    room.browserPlan || {
      entry: files.find((x) => x.endsWith('index.html')) || 'index.html',
      site: '',
      steps: '',
      mobile: false,
    },
  );
  const [sites, list] = useState<string[]>([]),
    [busy, lock] = useState(false),
    [error, fail] = useState(''),
    [report, show] = useState<Obj>();
  useEffect(() => {
    request('browserSites')
      .then(list)
      .catch((e) => fail(e.message));
  }, []);
  async function run() {
    lock(true);
    fail('');
    show(undefined);
    try {
      show(
        await request('browserCheck', {
          ...scope,
          draft: plan.site ? undefined : scope.draft,
          plan,
          confirm: true,
        }),
      );
    } catch (e) {
      fail((e as Error).message);
    } finally {
      lock(false);
    }
  }
  return (
    <div className="brief">
      <p>
        Use a fresh browser with no saved accounts. Local pages run project scripts from eligible files. Live
        checks use GET requests on the chosen site. Enter sample data only. Steps and results stay in this
        chat.
      </p>
      <label className="field">
        Target
        <select
          disabled={busy}
          value={plan.site}
          onChange={(e) => set({ ...plan, compiled: false, site: e.target.value, entry: 'index.html' })}
        >
          <option value="">Workspace {scope.draft ? 'with draft' : 'checkout'}</option>
          {sites.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </label>
      <label className="field">
        Page path
        <input
          list="checkPages"
          value={plan.entry}
          disabled={busy}
          onChange={(e) => set({ ...plan, entry: e.target.value })}
        />
      </label>
      <datalist id="checkPages">
        {files
          .filter((x) => /\.html?$/i.test(x))
          .map((x) => (
            <option key={x}>{x}</option>
          ))}
      </datalist>
      <label className="field">
        Steps
        <textarea
          rows={5}
          value={plan.steps}
          disabled={busy}
          placeholder={'fill #query = lamp\nclick button.search\nvisible #results\nexpect Desk lamp'}
          onChange={(e) => set({ ...plan, steps: e.target.value })}
        />
      </label>
      <small>
        One line per action. Use CSS for click, fill and visible. Use expect for visible text. Include an
        expect or visible assertion to verify the result.
      </small>
      <label className="toggle">
        <input
          type="checkbox"
          checked={plan.mobile}
          disabled={busy}
          onChange={(e) => set({ ...plan, mobile: e.target.checked })}
        />
        Mobile width
      </label>
      {!plan.site && (
        <label className="toggle">
          <input
            type="checkbox"
            disabled={busy}
            checked={!!plan.compiled}
            onChange={(e) => set({ ...plan, compiled: e.target.checked, entry: 'index.html' })}
          />
          Run npm run build in a temporary copy and preview dist
        </label>
      )}
      <button className="primary" disabled={busy || room.busy} onClick={run}>
        {busy ? 'Running...' : 'Run and save steps'}
      </button>
      {busy && (
        <button onClick={() => request('stop', { id: 'browser' }).catch((e) => fail(e.message))}>Stop</button>
      )}
      {error && <p role="alert">{error}</p>}
      {report && (
        <>
          <strong>{report.ok ? 'Passed' : 'Failed'}</strong>
          <pre>{report.text}</pre>
          {report.screenshot && (
            <img
              style={{ maxWidth: '100%' }}
              alt="Browser result"
              src={'data:image/jpeg;base64,' + report.screenshot}
            />
          )}
        </>
      )}
      {room.messages
        .filter((m: Obj) => m.browserResult)
        .slice(-5)
        .reverse()
        .map((m: Obj) => (
          <details key={m.id}>
            <summary>
              {new Date(m.at).toLocaleString()} / {m.browserResult.ok ? 'Passed' : 'Failed'}
            </summary>
            <pre>{m.text}</pre>
          </details>
        ))}
    </div>
  );
}
