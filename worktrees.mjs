import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

// Only eligible snapshot files enter this scratch repository. No link to the
// actual checkout, original refs, remotes, hooks, or user configuration.
export function openWorktree(container) {
  const storage = join(container, 'store'),
    dir = join(container, 'edits');
  const git = (...args) =>
    execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args], {
      cwd: container,
      timeout: 10000,
      stdio: 'ignore',
      env: {
        PATH: process.env.PATH,
        HOME: container,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_TERMINAL_PROMPT: '0',
      },
    });
  git('init', '--bare', storage);
  git('--git-dir=' + storage, 'worktree', 'add', '--orphan', '-b', 'edits', dir);
  return {
    dir,
    checkpoint() {
      git('-C', dir, 'add', '--force', '--all');
      git(
        '-C',
        dir,
        '-c',
        'user.name=Workspace',
        '-c',
        'user.email=workspace@localhost',
        'commit',
        '--allow-empty',
        '-m',
        'Starting snapshot',
      );
    },
  };
}
export function combineChanges(project, parts) {
  const files = new Map();
  if (!Array.isArray(parts) || parts.length < 2 || parts.length > 3)
    throw Error('Choose two or three drafts.');
  for (const part of parts) {
    if (part.root !== project.root || part.project !== project.id || part.needsReview || !part.changes.length)
      throw Error('Incompatible drafts.');
    for (const c of part.changes) {
      const prior = files.get(c.name);
      if (prior && (prior.body !== c.body || prior.old !== c.old))
        throw Error('Conflicting edits to ' + c.name + '. Review the separate drafts.');
      files.set(c.name, c);
    }
  }
  const changes = [...files.values()];
  const names = new Set(changes.map((c) => c.name.normalize('NFC').toLowerCase()));
  if (
    names.size !== changes.length ||
    [...names].some((n) => n.split('/').some((_, i, a) => i > 0 && names.has(a.slice(0, i).join('/'))))
  )
    throw Error('Conflicting file paths. Review the separate drafts.');
  if (changes.length > 100 || Buffer.byteLength(JSON.stringify(changes)) > 2000000)
    throw Error('Combined changes exceed the draft limit.');
  return { root: project.root, project: project.id, changes };
}
