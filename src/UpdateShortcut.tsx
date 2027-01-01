import React, { useEffect, useState } from 'react';
import { canRestart } from '../presentation.mjs';

type Obj = Record<string, any>;

export function UpdateShortcut({ preview, load, disabled, install, pending = false }: {
  preview?: Obj;
  load?: () => Promise<Obj>;
  disabled: boolean;
  install: (update: Obj) => void;
  pending?: boolean;
}) {
  const [saved, setSaved] = useState<Obj>();
  // The parent keys this component by room, workspace and applied proposal.
  useEffect(() => {
    if (!load) return;
    let live = true;
    load().then(update => { if (live) setSaved(update); })
      .catch(() => { if (live) setSaved({ error: 'Update preview unavailable. Open Changes to retry.' }); });
    return () => { live = false; };
  }, []);
  const update = preview || saved;
  if (!update) return null;
  if (update.error) return <div className="warning">{update.error}</div>;
  if (!update.changed.length) return null;
  return (
    <div className="updateShortcut">
      <details>
        <summary>Local Meetup update / {update.changed.length} files / Review full diff</summary>
        <pre>{update.changed.join('\n')}</pre>
        <pre>{update.diff}</pre>
      </details>
      {canRestart(update) ? <>
        <small>Runs the saved checkout with Mac permissions, backs up the database and restarts all profiles.</small>
        <button type="button" className="primary" disabled={disabled} onClick={() => install(update)}>
          {pending ? 'Apply, verify and restart' : 'Verify and restart'}
        </button>
      </> : <small>Installer or dependency changes require a manual update on the host.</small>}
    </div>
  );
}
