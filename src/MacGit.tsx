import React, { useState } from 'react';

type Status = {
  branch: string;
  head: string | null;
  upstream?: string;
  target?: string;
  repository?: string;
  fetchedAt?: number;
  ahead: number | null;
  behind: number | null;
  staged: number;
  unstaged: number;
  conflicts: number;
  untracked: number;
  inProgress: boolean;
  publish?: boolean;
  paths?: string[];
  review?: string;
  diff?: string;
  committed?: string;
  commitDiff?: string;
  subject?: string;
  verified?: string;
};

export function MacGit({
  request,
  disabled,
  revision,
  dirty,
}: {
  request: (op: string, args: Record<string, unknown>) => Promise<Status>;
  disabled: boolean;
  revision?: string;
  dirty?: boolean;
}) {
  const [s, setStatus] = useState<Status>();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const [selected, select] = useState<string[]>([]);
  const [subject, setSubject] = useState('');
  async function run(
    op:
      | 'gitStatus'
      | 'gitFetch'
      | 'gitAdvance'
      | 'gitFiles'
      | 'gitPreview'
      | 'gitCommit'
      | 'gitRecover'
      | 'gitPush',
  ) {
    if (disabled || pending) return;
    if (op !== 'gitStatus' && !s?.repository) return;
    const destination = 'github.com/' + s?.repository + ' / ' + s?.branch;
    const prompt =
      op === 'gitFetch'
        ? 'Fetch ' + destination + ' into ' + s?.upstream + ' on the Mac?'
        : op === 'gitAdvance'
          ? 'Update ' +
            destination +
            ' on the Mac from ' +
            s?.head +
            ' to cached commit ' +
            s?.target +
            '? This changes local files without fetching.'
          : op === 'gitCommit'
            ? 'Commit the reviewed diff locally on ' + destination + '?\n' + subject
            : op === 'gitPush'
              ? 'Push ' +
                s?.subject +
                ' (' +
                s?.head +
                ')' +
                ' to ' +
                destination +
                ' replacing ' +
                s?.target +
                '? This can trigger deployment. Confirm only if deployment is authorized or does not apply.'
              : '';
    if (prompt && !window.confirm(prompt)) return;
    setPending(true);
    setNotice('');
    try {
      const expected = s && {
        branch: s.branch,
        head: s.head,
        upstream: s.upstream,
        target: s.target,
        repository: s.repository,
      };
      const result = await request(
        op,
        op === 'gitStatus'
          ? {}
          : {
              confirm: true,
              expected,
              paths: selected,
              subject,
              review: s?.review,
              deploymentConfirmed: op === 'gitPush',
            },
      );
      setStatus(result);
      if (op !== 'gitPreview') select([]);
      if (op === 'gitCommit') setSubject('');
      if (op === 'gitFetch') setNotice('Fetch completed.');
      if (op === 'gitAdvance') setNotice('Mac checkout advanced.');
      if (result.committed) setNotice('Local commit pending push. Approval expires 10 minutes after commit.');
      if (result.verified) setNotice('Verified GitHub branch at ' + result.verified);
    } catch (error) {
      select([]);
      setStatus(undefined);
      setNotice((error as Error).message);
    } finally {
      setPending(false);
    }
  }
  const blocked = disabled || pending;
  return (
    <section>
      <button type="button" className="secondary" disabled={blocked} onClick={() => run('gitStatus')}>
        {pending ? 'Checking Mac...' : s ? 'Refresh Mac Git status' : 'Mac Git status'}
      </button>
      {notice && <p role="status">{notice}</p>}
      {s && (
        <>
          <p>
            Mac checkout / <bdi>{s.branch === '(detached)' ? 'Detached HEAD' : s.branch}</bdi>
            {' / '}
            <code title={s.head || ''}>{s.head?.slice(0, 12) || 'No commits'}</code>
          </p>
          <p>
            {s.staged} staged, {s.unstaged} unstaged, {s.untracked} untracked, {s.conflicts} conflicts.
            {s.inProgress && ' Git operation in progress.'}
          </p>
          <p>
            {s.upstream ? (
              <>
                Cached upstream <bdi>{s.upstream}</bdi> {s.target?.slice(0, 12)}
                {s.ahead === null
                  ? ' (comparison unavailable)'
                  : ' / ' +
                    s.ahead +
                    ' ahead, ' +
                    s.behind +
                    ' behind' +
                    (s.ahead && s.behind ? ' (diverged)' : '')}
              </>
            ) : (
              'No upstream configured.'
            )}
          </p>
          <p>
            Last companion fetch for this tip this session /{' '}
            {s.fetchedAt ? new Date(s.fetchedAt).toLocaleString() : 'unknown'}
          </p>
          <p>
            Installed companion source / {revision?.slice(0, 12) || 'unknown'}
            {dirty ? ' (dirty build)' : ''}
          </p>
          {s.repository ? (
            <>
              <button type="button" className="secondary" disabled={blocked} onClick={() => run('gitFetch')}>
                Fetch from {s.repository}
              </button>
              <button
                type="button"
                className="secondary"
                disabled={
                  blocked ||
                  !s.target ||
                  s.ahead !== 0 ||
                  !s.behind ||
                  !!(s.staged || s.unstaged || s.untracked || s.conflicts || s.inProgress)
                }
                onClick={() => run('gitAdvance')}
              >
                Fast-forward to cached tip
              </button>
              {s.publish ? (
                <>
                  {s.commitDiff && <pre style={{ maxHeight: '45vh', overflow: 'auto' }}>{s.commitDiff}</pre>}
                  {s.ahead === 1 && s.behind === 0 && !s.committed ? (
                    <button type="button" disabled={blocked} onClick={() => run('gitRecover')}>
                      Review existing local commit
                    </button>
                  ) : (
                    !s.committed && (
                      <p>
                        {s.ahead
                          ? 'Existing local commits require manual publication.'
                          : 'Fetch first. A new commit requires no staged files and a branch in sync with its cached tip.'}
                      </p>
                    )
                  )}
                  {!s.diff && !s.committed && (
                    <button
                      type="button"
                      className="secondary"
                      disabled={
                        blocked ||
                        !!s.staged ||
                        !!s.conflicts ||
                        s.inProgress ||
                        s.ahead !== 0 ||
                        s.behind !== 0
                      }
                      onClick={() => run('gitFiles')}
                    >
                      Choose changes to commit
                    </button>
                  )}
                  {s.paths && (
                    <fieldset disabled={blocked}>
                      <legend>Modified and new workspace text files</legend>
                      {!s.paths.length && <p>No eligible changes.</p>}
                      {s.paths.map((path) => (
                        <div key={path}>
                          <label>
                            <input
                              type="checkbox"
                              checked={selected.includes(path)}
                              onChange={(e) =>
                                select(
                                  e.target.checked ? [...selected, path] : selected.filter((n) => n !== path),
                                )
                              }
                            />
                            <bdi>{path}</bdi>
                          </label>
                        </div>
                      ))}
                      <input
                        aria-label="Commit subject"
                        placeholder="Commit subject"
                        maxLength={120}
                        value={subject}
                        onChange={(e) => setSubject(e.target.value)}
                      />
                      <button
                        type="button"
                        disabled={!subject.trim() || !selected.length || selected.length > 50}
                        onClick={() => run('gitPreview')}
                      >
                        Review selected changes
                      </button>
                    </fieldset>
                  )}
                  {s.diff && (
                    <>
                      <p>
                        <bdi>{subject}</bdi> / {selected.length} files. Check for secrets before committing.
                      </p>
                      <pre style={{ maxHeight: '45vh', overflow: 'auto' }}>{s.diff}</pre>
                      <button type="button" disabled={blocked} onClick={() => run('gitCommit')}>
                        Commit reviewed diff
                      </button>
                      <button type="button" disabled={blocked} onClick={() => run('gitFiles')}>
                        Reselect
                      </button>
                    </>
                  )}
                  {s.committed && (
                    <p>
                      <bdi>{s.subject}</bdi>{' '}
                      <button
                        type="button"
                        disabled={blocked || !!s.staged || !!s.conflicts || s.inProgress}
                        onClick={() => run('gitPush')}
                      >
                        Push {s.committed.slice(0, 12)} to {s.repository}/{s.branch}
                      </button>
                    </p>
                  )}
                </>
              ) : (
                <p>Publication requires separate local git-publish permission and a matching push URL.</p>
              )}
            </>
          ) : (
            <p>
              Sync requires reviewed access, local Git sync permission and a matching GitHub origin and
              branch.
            </p>
          )}
        </>
      )}
    </section>
  );
}
