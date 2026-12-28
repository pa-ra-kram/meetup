import React from 'react';

type Share = { root: string; write: boolean; freecad: boolean };
export type Companion = { online: boolean; paired: boolean; shares: Share[]; tools: { name: string }[] };

export function MacStatus({
  mac,
  working,
  unpair,
}: {
  mac: Companion;
  working: boolean;
  unpair: () => void;
}) {
  return (
    <section className="macDevice">
      <div className="pair">
        <strong>Mac workstation</strong>
        <span className={mac.online ? 'macHere' : 'macAway'}>
          {mac.online ? 'Online' : mac.paired ? 'Offline' : 'Unpaired'}
        </span>
      </div>
      <p>
        {mac.shares.length
          ? 'Shared folders: ' + mac.shares.map((s) => s.root.slice(4)).join(', ')
          : mac.paired
            ? 'Waiting for the Mac to connect.'
            : 'Set up a new pairing to reconnect.'}
      </p>
      <p>
        Choose a workspace in Project settings. Mac edits require your review.
        {mac.tools.length > 0 && ' FreeCAD read tools are available for approved projects.'}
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
            <option key={s.root} value={s.root} disabled={!mac.online}>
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
