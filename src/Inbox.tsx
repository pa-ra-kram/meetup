import React, { useState } from 'react';
import { people } from '../core.mjs';
type Obj = Record<string, any>;
type Request = { request: (name: string, body?: Obj) => Promise<any>; fail: (e: Error) => void };
export function Evidence({ request, fail }: Request) {
  return (
    <>
      <button
        className="secondary"
        onClick={async () => {
          try {
            const data = await request('evidence');
            const link = document.createElement('a');
            link.href = URL.createObjectURL(
              new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
            );
            link.download = 'run-history.json';
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 5000);
          } catch (e) {
            fail(e as Error);
          }
        }}
      >
        Export run history
      </button>
      <small>
        Timings, roles, checks and revisions. Excludes conversation text, files and tool arguments.
      </small>
    </>
  );
}
export function Inbox({
  rooms,
  projects,
  select,
}: {
  rooms: Obj[];
  projects: Obj[];
  select: (id: string) => void;
}) {
  const [filter, setFilter] = useState('');
  const query = filter.trim().toLowerCase();
  const active = rooms.filter(
    (r) =>
      r.work &&
      !r.archived &&
      (!query ||
        [r.title, projects.find((p) => p.id === r.project)?.title, r.work.lead].some(
          (value) => typeof value === 'string' && value.toLowerCase().includes(query),
        )),
  );
  const groups: [string, Obj[]][] = [
    ['In progress', active.filter((r) => r.busy)],
    ['Needs attention', active.filter((r) => !r.busy && r.work.needs)],
    ['Recent', active.filter((r) => !r.busy && !r.work.needs).slice(0, 15)],
  ];
  return (
    <div className="runInbox">
      <label className="field">
        Filter by chat title, project title, or lead
        <input type="search" value={filter} onChange={(e) => setFilter(e.target.value)} />
      </label>
      {!active.length && (
        <p>
          {query ? 'No matching chats.' : 'Runs and pending approvals across your chats will appear here.'}
        </p>
      )}
      {active
        .filter((r) => r.schedule?.at)
        .map((r) => (
          <button key={'scheduled' + r.id} onClick={() => select(r.id)}>
            <span>
              {r.title}
              <small>Scheduled / {r.schedule.kind||'verify'}</small>
            </span>
            <b>{new Date(r.schedule.at).toLocaleString()}</b>
          </button>
        ))}
      {groups.map(
        ([title, list]) =>
          !!list.length && (
            <section key={title}>
              <h3>
                {title} / {list.length}
              </h3>
              {list.map((r) => (
                <button key={r.id} onClick={() => select(r.id)}>
                  <span>
                    {r.title}
                    <small>
                      {[
                        projects.find((p) => p.id === r.project)?.title,
                        r.work.device,
                        r.work.lead,
                        new Date(r.updated).toLocaleString(),
                      ]
                        .filter(Boolean)
                        .join(' / ')}
                    </small>
                  </span>
                  <b>
                    {r.work.pending.length && !r.busy ? r.work.pending.length + ' pending' : r.work.stage}
                  </b>
                </button>
              ))}
            </section>
          ),
      )}
    </div>
  );
}
export function RunControls({
  request,
  fail,
  user,
  busy,
  draft,
  clear,
  hasFiles,
  prepare,
}: Request & {
  user?: Obj;
  busy: boolean;
  draft: string;
  clear: () => void;
  hasFiles: boolean;
  prepare: (text: string) => void;
}) {
  const [working, set] = useState(false);
  const run = user?.run;
  if (!user || !run) return null;
  async function send(kind: string) {
    if (working) return;
    set(true);
    try {
      await request('control', { kind, id: user?.id, text: kind === 'pause' ? '' : draft });
      if (kind !== 'pause') clear();
    } catch (e) {
      fail(e as Error);
    } finally {
      set(false);
    }
  }
  const blocked = working || hasFiles || !draft.trim() || draft.length > 4000;
  return (
    <>
      {run.questions?.length > 0 && (
        <details className="sideQuestions" open>
          <summary>Side questions / {(people as Obj)[user.targets[0]]}</summary>
          {run.questions.map((q: Obj) => (
            <div key={q.at}>
              <b>{q.text}</b>
              <p>{q.answer || q.error || 'Answering...'}</p>
            </div>
          ))}
        </details>
      )}
      {busy && !run.finished && !run.halt && (
        <div className="steer">
          <strong>{run.stage}</strong>
          <button
            disabled={working || run.dispatching}
            title="Stop this attempt and keep its record"
            onClick={() => send('pause')}
          >
            Pause
          </button>
          <button
            disabled={blocked}
            title="Ask the lead on the server without changing this run"
            onClick={() => send('question')}
          >
            Ask lead
          </button>
          {!user.independent && !user.blind && (
            <button
              disabled={blocked || run.dispatching}
              title="Stop and start a fresh turn with these instructions. Edits require review."
              onClick={() => send('revise')}
            >
              Revise task
            </button>
          )}
        </div>
      )}
      {!busy && run.stage === 'Paused' && (
        <div className="steer">
          <strong>Paused</strong>
          {!user.independent && !user.blind && (
            <button
              disabled={working || hasFiles || !!draft}
              onClick={async () => {
                set(true);
                try {
                  await request('resumeRun', { id: user.id, confirm: true });
                } catch (e) {
                  fail(e as Error);
                } finally {
                  set(false);
                }
              }}
            >
              Resume for review
            </button>
          )}
          <button
            onClick={() =>
              prepare(
                user.targets.map((v: string) => '@' + v).join(' ') +
                  ' Inspect progress on the paused request and identify the next safe step. Original task: ' +
                  user.text,
              )
            }
          >
            Prepare restart plan
          </button>
        </div>
      )}
    </>
  );
}
