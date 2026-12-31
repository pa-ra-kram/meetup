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
    [repeat, period] = useState('0'),
    [error, fail] = useState('');
  const s = room.schedule;
  async function save(cancel = false) {
    try {
      fail('');
      await request('schedule', {
        key: project.workspaceKey,
        confirm: true,
        at: new Date(at).getTime(),
        repeat: Number(repeat),
        cancel,
      });
    } catch (e) {
      fail((e as Error).message);
    }
  }
  return (
    <details className="brief">
      <summary>Schedule tests and build{s?.at ? ' / ' + new Date(s.at).toLocaleString() : ''}</summary>
      <p>
        Runs on the latest checkout in isolation when the service is idle. Excludes drafts. Logs results here,
        without calling providers. The server and selected workspace must be online.
      </p>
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
      <button className="primary" disabled={!at || room.busy} onClick={() => save()}>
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
