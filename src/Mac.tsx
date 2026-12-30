import React from 'react';

type Share = { milestones?: string; trusted?: boolean; root: string; write: boolean; freecad: boolean };
type Health = {
  version?: string;
  revision?: string;
  dirty?: boolean;
  uptime?: number;
  capacity?: number;
  providers: Record<string, boolean>;
  cad: string;
  unavailable: string[];
  degraded: boolean;
};
export type Companion = {
  online: boolean;
  paired: boolean;
  shares: Share[];
  tools: { name: string }[];
  protocol?: number;
  incompatible?: boolean;
  maintenance?: boolean;
  health?: Health;
  lastSeen?: number;
  active?: number;
  history?: { at: number; message: string }[];
};

function Diagnostics({ mac }: { mac: Companion }) {
  const h = mac.health;
  return (
    <>
      {!mac.online && mac.lastSeen && <p>Last seen {new Date(mac.lastSeen).toLocaleString()}</p>}
      {mac.incompatible ? (
        <p>Unsupported protocol {mac.protocol}. New tasks are blocked.</p>
      ) : h ? (
        <>
          <p>
            {mac.online ? 'Companion' : 'Last reported companion'} {h.version || 'unknown'} / protocol{' '}
            {mac.protocol}
            {' / '}
            {h.revision?.slice(0, 12) || 'revision unknown'}
            {h.dirty === true ? ' (dirty build)' : h.dirty === false ? ' (clean build)' : ''}
          </p>
          <p>
            {mac.online && (
              <>
                {mac.active ?? 0} of {h.capacity ?? '?'} tasks active.{' '}
              </>
            )}
            {h.uptime !== undefined && (
              <>
                Reported uptime {Math.floor(h.uptime / 3600)}h {Math.floor(h.uptime / 60) % 60}m.
              </>
            )}
          </p>
          <p>
            {['chatgpt', 'claude', 'gemini']
              .map(
                (key, i) =>
                  ['Codex', 'Claude', 'Gemini'][i] +
                  ' ' +
                  (h.providers[key] === undefined ? 'unknown' : h.providers[key] ? 'found' : 'missing'),
              )
              .join(', ')}
            . CLI sign-in unchecked.
          </p>
          <p>
            FreeCAD tool discovery: {h.cad}.
            {h.cad === 'available' && ' Document identity is checked on each approved read.'}
          </p>
          {!!h.unavailable.length && <p>Unavailable folders: {h.unavailable.join(', ')}</p>}
        </>
      ) : (
        mac.online && <p>{mac.protocol ? 'Health unavailable.' : 'Legacy companion. Health unavailable.'}</p>
      )}
      {!!mac.history?.length && (
        <details>
          <summary>Recent device events</summary>
          {mac.history.map(({ at, message }, i) => (
            <p key={i}>
              {new Date(at).toLocaleString()} - {message}
            </p>
          ))}
        </details>
      )}
    </>
  );
}

export function MacStatus({
  mac,
  working,
  unpair,
}: {
  mac: Companion;
  working: boolean;
  unpair: () => void;
}) {
  const status = !mac.paired
    ? 'Unpaired'
    : !mac.online
      ? 'Offline'
      : mac.incompatible
        ? 'Incompatible'
        : mac.maintenance
          ? 'Maintenance'
          : [mac.active ? 'Busy' : 'Online', mac.health?.degraded && 'Degraded'].filter(Boolean).join(' / ');
  return (
    <section className="macDevice">
      <div className="pair">
        <strong>Mac workstation</strong>
        <span
          className={
            mac.online && !mac.maintenance && !mac.incompatible && !mac.health?.degraded
              ? 'macHere'
              : 'macAway'
          }
        >
          {status}
        </span>
      </div>
      {mac.paired && <Diagnostics mac={mac} />}
      {!mac.incompatible && (
        <p>
          {mac.shares.length
            ? (mac.online ? 'Available folders: ' : 'Last shared folders: ') +
              mac.shares.map((s) => s.root.slice(4)).join(', ')
            : !mac.paired
              ? 'Set up a new pairing to reconnect.'
              : mac.online
                ? 'No folders available.'
                : 'Waiting for the Mac to connect.'}
        </p>
      )}
      <p>
        Choose a workspace in Project settings. Mac edits require review unless trusted development is enabled
        locally and in the project.
      </p>
      {mac.paired && (
        <button
          className="quiet"
          disabled={working}
          onClick={() => {
            if (confirm('Unpair this Mac? Reconnecting requires a new pairing on both machines.')) unpair();
          }}
        >
          Unpair Mac
        </button>
      )}
    </section>
  );
}

export function WorkspacePicker({
  mac,
  root,
  choose,
}: {
  mac?: Companion;
  root?: string;
  choose: (root: string) => void;
}) {
  const remote = root?.startsWith('mac:');
  if (!mac?.paired && !remote) return null;
  return (
    <>
      <label className="field">
        Workspace
        <select value={remote ? root : ''} onChange={(e) => choose(e.target.value)}>
          <option value="">Homeserver</option>
          {remote && !mac?.shares.some((s) => s.root === root) && (
            <option value={root}>Mac / {root?.slice(4)} (unavailable)</option>
          )}
          {mac?.shares.map((s) => (
            <option key={s.root} value={s.root} disabled={!mac.online || mac.maintenance}>
              Mac / {s.root.slice(4)}
              {mac.online ? '' : ' (offline)'}
            </option>
          ))}
        </select>
      </label>
      {remote && (
        <p>
          Plan, Build, checks and approved edits run on your Mac. Discussion stays on the server. Referenced
          text, replies, diffs and check results are saved in this chat. No automatic fallback.
        </p>
      )}
    </>
  );
}
