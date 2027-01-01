import React, { useState, useEffect, useRef } from 'react';
type Obj = Record<string, any>;
export function Schedule({
  room,
  project,
  request,
}: {
  room: Obj;
  project: Obj;
  request: (op: string, b?: Obj) => Promise<any>;
}) {
  const [at, set] = useState(''),
    [repeat, period] = useState(String(room.schedule?.repeat || 0)),
    [kind, choose] = useState(room.schedule?.kind || 'verify'),
    [task, describe] = useState(room.schedule?.task || ''),
    [by, who] = useState(room.schedule?.by || 'chatgpt'),
    [useQuota, consent] = useState(false),
    [error, fail] = useState('');
  const s = room.schedule;
  const paid = kind === 'plan' || kind === 'build';
  async function save(cancel = false) {
    try {
      fail('');
      await request('schedule', {
        key: project.workspaceKey,
        confirm: true,
        at: new Date(at).getTime(),
        repeat: Number(repeat),
        kind,
        by,
        task,
        useQuota,
        plan: room.browserPlan,
        cancel,
      });
    } catch (e) {
      fail((e as Error).message);
    }
  }
  return (
    <details className="brief">
      <summary>Scheduled work{s?.at ? ' / ' + new Date(s.at).toLocaleString() : ''}</summary>
      <p>
        Runs while the service is idle, even when this tab is closed. One schedule per chat. The selected
        workspace must be online. Results appear here.
      </p>
      {s && (
        <details>
          <summary>
            Saved job / {s.kind || 'verify'} {s.by && ' / ' + s.by}
          </summary>
          <pre>{s.task || JSON.stringify(s.plan || 'Tests and build', null, 2)}</pre>
        </details>
      )}
      {s && ['Pending review','Unavailable','Failed','Interrupted','Needs attention'].includes(s.result) &&
        <button disabled={room.busy} onClick={async()=>{
          if(!confirm('Run the saved job at the next idle opportunity? A participant task uses subscription quota.'))return;
          try {fail('');await request('schedule',{runNow:true,confirm:true,finished:s.finished,key:project.workspaceKey})}
          catch(e){fail((e as Error).message)}
        }}>Run missed task now</button>}
      <select
        aria-label="Job"
        value={kind}
        onChange={(e) => {
          choose(e.target.value);
          consent(false);
        }}
      >
        <option value="verify">Tests and build</option>
        <option value="browser">Saved browser check</option>
        <option value="plan">Inspect and report</option>
        <option value="build">Prepare a draft</option>
      </select>
      {kind === 'browser' &&
        (room.browserPlan ? (
          <>
            <p>Runs these steps against the checkout or live site, excluding drafts.</p>
            <pre>{JSON.stringify(room.browserPlan, null, 2)}</pre>
          </>
        ) : (
          <p>Run a check in Browser first.</p>
        ))}
      {paid && (
        <>
          <select
            aria-label="Scheduled participant"
            value={by}
            onChange={(e) => {
              who(e.target.value);
              consent(false);
            }}
          >
            <option value="chatgpt">ChatGPT</option>
            <option value="claude">Claude</option>
            <option value="gemini">Gemini</option>
          </select>
          <textarea
            rows={4}
            maxLength={4000}
            placeholder="Describe the recurring task without mentions"
            value={task}
            onChange={(e) => describe(e.target.value)}
          />
          <p>
            Uses the current project context and checkout without this chat's history. Pending approvals or
            drafts skip the run. Changes always wait for review.
          </p>
          <label className="toggle">
            <input type="checkbox" checked={useQuota} onChange={(e) => consent(e.target.checked)} />
            Allow subscription usage for this schedule
          </label>
        </>
      )}
      {s?.result && (
        <p>
          {s.result} / {new Date(s.finished || s.started).toLocaleString()}
        </p>
      )}
      <input
        type="datetime-local"
        aria-label="First check"
        value={at}
        onChange={(e) => set(e.target.value)}
      />
      <select aria-label="Repeat" value={repeat} onChange={(e) => period(e.target.value)}>
        <option value="0">Once</option>
        <option value="1">Every 24 hours</option>
        <option value="7">Every 7 days</option>
      </select>
      {error && <p role="alert">{error}</p>}
      <button
        className="primary"
        disabled={
          !at ||
          room.busy ||
          (paid && (!useQuota || !task.trim())) ||
          (kind === 'browser' && !room.browserPlan)
        }
        onClick={() => save()}
      >
        {s?.at ? 'Replace schedule' : 'Schedule'}
      </button>
      {s && (
        <button disabled={room.busy} onClick={() => save(true)}>
          Clear schedule
        </button>
      )}
    </details>
  );
}

export function Alerts({ rooms, profile }: { rooms: Obj[]; profile: string }) {
  const previous = useRef(new Set<string>());
  useEffect(() => {
    const active = new Set<string>(rooms.filter((r) => r.busy).map((r) => r.id));
    if (
      sessionStorage.getItem('alerts/' + profile) &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted'
    ) {
      for (const id of previous.current)
        if (!active.has(id)) {
          try {
            new Notification('Meetup', {
              body: 'A task finished. Open your work inbox for details.',
              tag: 'meetup-work',
            });
          } catch {}
          break;
        }
    }
    previous.current = active;
  }, [rooms, profile]);
  return null;
}
export function AlertToggle({ profile }: { profile: string }) {
  const key = 'alerts/' + profile;
  const [enabled, set] = useState(!!sessionStorage.getItem(key)),
    [error, fail] = useState('');
  if (typeof Notification === 'undefined') return null;
  return (
    <>
      <label className="toggle">
        <input
          type="checkbox"
          checked={enabled}
          onChange={async (e) => {
            fail('');
            if (e.target.checked) {
              if ((await Notification.requestPermission()) !== 'granted')
                return fail('Notifications are blocked in this browser.');
              sessionStorage.setItem(key, '1');
              set(true);
            } else {
              sessionStorage.removeItem(key);
              set(false);
            }
          }}
        />
        Notify me of completed work while this tab is connected
      </label>
      {error && <small>{error}</small>}
    </>
  );
}
