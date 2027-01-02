import React from 'react';
import { reviewProgress, reviewRecovery } from '../presentation.mjs';

type Entry = Record<string, any>;
const seconds = (ms: number) => (ms / 1000).toFixed(ms < 10000 ? 1 : 0) + 's';

export function Development({
  developer,
  user,
  messages,
  busy,
  inspect,
  continueRun,
}: {
  developer: boolean;
  user?: Entry;
  messages: Entry[];
  busy?: boolean;
  inspect: (id: string) => void;
  continueRun: (text: string) => void;
}) {
  const recovery = reviewRecovery(user,messages);
  if (!user?.run || (!recovery && !user.flow && user.access!=='build' && !user.run.questions && !user.run.halt && user.run.stage!=='Interrupted')) return null;
  const run = user.run,
    turns = messages.filter((m) => m.parent === user.id);
  const latest = recovery?.draft || turns.findLast((m) => m.patch),
    patch = latest?.patch;
  const status = recovery ? recovery.stage : !run.incomplete?.length && run.finished && patch && patch.state !== 'pending' ? patch.state : run.stage;
  const failed = run.finished && ['Interrupted', 'Needs attention'].includes(run.stage);
  const check = patch?.check;
  const reviews = recovery || reviewProgress(user, turns);
  return (
    <section className="development" aria-label="Development progress">
      <details>
        <summary>
          <strong>{status}</strong>
          {developer && <span>{turns[0]?.execution || 'Server'}</span>}
          {patch?.commit && (
            <span>
              {patch.pushed ? 'Pushed' : 'Committed'} {patch.commit.slice(0, 8)}
            </span>
          )}
          {patch && <span>{patch.files.length} {patch.files.length===1?'file':'files'}</span>}
          {check && <span>{check.ok ? 'Checks passed' : 'Check failed'}</span>}
          {reviews && <span>{reviews.approved}/{reviews.total} approved</span>}
          {developer && run.finished && <span>{seconds(run.finished - run.started)}</span>}
        </summary>
        {developer && recovery && <p>Review retry / revision {patch.revision}. {recovery.reviewers.map((m: Entry)=>m.by+' '+m.verdict).join(', ')}</p>}
        {developer && user.routingMs != null && <p>Auto routing {seconds(user.routingMs)}</p>}
        {run.steps.map((s: Entry, i: number) => (
          <p key={i}>
            {s.stage} {run.steps[i + 1] && seconds(run.steps[i + 1].at - s.at)}
          </p>
        ))}
        {developer && turns.map((m) => (
          <p key={m.id}>
            {m.by} / {m.reviewFocus || m.role || m.access} / {m.verdict || m.status}
            {m.providerAt && m.startedAt ? ' / setup ' + seconds(m.providerAt - m.startedAt) : ''}
            {m.providerMs ? ' / provider ' + seconds(m.providerMs) : ''}
          </p>
        ))}
        {run.incomplete?.length>0 && <p>Incomplete / {run.incomplete.join(', ')}. Changes / {patch?.state || 'none'}</p>}
        {failed && <p>Check the saved diff and working tree before continuing. No write was replayed.</p>}
      </details>
      {run.error && <span className="warning">{run.error}</span>}
      {patch?.gitWarning && <span className="warning">{patch.gitWarning}</span>}
      {latest && (
        <button disabled={busy} onClick={() => inspect(latest.id)}>
            View changes
        </button>
      )}
      {failed && (
        <button
          disabled={busy}
          onClick={() =>
            continueRun(
              '@' +
                turns[0]?.by +
                ' Inspect the last interrupted task and the current files. Report completed work and what remains before any edits.',
            )
          }
        >
          Prepare recovery
        </button>
      )}
    </section>
  );
}
