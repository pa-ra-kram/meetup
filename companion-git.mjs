import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const reviews = new Map();
const bindingFor = (id, s) => JSON.stringify([id, s.repository, s.branch, s.head, s.target]);
const fetched = new Map();
const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
export const githubRepo = value => typeof value === 'string' &&
  /^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,99}$/.test(value);

export function parseStatus(raw) {
  const headers = new Map();
  let staged = 0, unstaged = 0, conflicts = 0, untracked = 0;
  const records = raw.split('\0');
  for (let i = 0; i < records.length; i++) {
    const line = records[i];
    if (!line) continue;
    if (line.startsWith('# ')) {
      const split = line.indexOf(' ', 2);
      headers.set(line.slice(2, split), line.slice(split + 1));
    } else if (line.startsWith('? ')) untracked++;
    else if (line.startsWith('u ')) conflicts++;
    else if (/^[12] /.test(line)) {
      if (line[2] !== '.') staged++;
      if (line[3] !== '.') unstaged++;
      if (line[0] === '2') i++; // Original path is a separate NUL-delimited field.
    } else throw Error('Unknown Git status record.');
  }
  const head = headers.get('branch.oid');
  const branch = headers.get('branch.head');
  const upstream = headers.get('branch.upstream');
  if (!branch || !(oid.test(head) || head === '(initial)')) throw Error('Invalid Git status.');
  const ab = /^\+(\d+) -(\d+)$/.exec(headers.get('branch.ab'));
  return {
    head: head === '(initial)' ? null : head, branch, upstream,
    ahead: ab ? Number(ab[1]) : null, behind: ab ? Number(ab[2]) : null,
    staged, unstaged, conflicts, untracked,
  };
}

export function validateSync(op, current, expected) {
  if (!current.repository || !expected ||
      ['branch', 'head', 'upstream', 'target', 'repository'].some(k => current[k] !== expected[k]))
    throw Error('Git settings or revisions changed. Refresh Mac Git status.');
  if (current.branch==='meetup-local') throw Error('Private branch is local only.');
  if (op === 'gitFetch') return;
  if (['gitFiles', 'gitPreview', 'gitCommit', 'gitRecover', 'gitPush'].includes(op)) {
    if (!current.publish || !oid.test(current.target) || !oid.test(current.head) ||
        (!['gitRecover','gitPush'].includes(op) && current.head !== current.target) || current.inProgress || current.conflicts || current.staged ||
        current.behind !== 0 || current.ahead !== (['gitRecover','gitPush'].includes(op) ? 1 : 0))
      throw Error('Publication requires local permission, an idle clean index and a matching upstream base.');
    return;
  }
  if (op !== 'gitAdvance' || !current.target || current.ahead !== 0 || !(current.behind > 0) ||
      current.staged || current.unstaged || current.untracked || current.conflicts || current.inProgress)
    throw Error('Fast-forward requires a clean, strictly behind branch with no operation in progress.');
}

export async function macGit(project, repository, op, args, signal, publication, workspacePaths) {
  const cwd = project.root;
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith('GIT_')) delete env[key];
  // Preserve the check sandbox's restriction without inheriting Git overrides.
  if (process.env.GIT_CONFIG_NOSYSTEM === '1') env.GIT_CONFIG_NOSYSTEM = '1';
  Object.assign(env, { GIT_NO_REPLACE_OBJECTS: '1', GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', GIT_OPTIONAL_LOCKS: '0',
    GIT_ALLOW_PROTOCOL: 'https:ssh', GIT_LFS_SKIP_SMUDGE: '1',
    GIT_SSH_COMMAND: '/usr/bin/ssh -o BatchMode=yes -o StrictHostKeyChecking=yes' });
  const git = (...params) => command(env, ...params);
  async function command(environment, ...params) {
    try {
      const { stdout } = await run('git', ['-c', 'core.fsmonitor=false',
        ...(params[0] === 'config' ? [] : ['-c', 'core.hooksPath=/dev/null']),
        '-c', 'submodule.recurse=false', '-c', 'http.followRedirects=false', ...params],
        { cwd, env: environment, signal, timeout: 25000, maxBuffer: 4000000 });
      return params[0]==='cat-file' ? stdout : stdout.replace(/\n$/, '');
    } catch {
      signal.throwIfAborted();
      throw Error('Mac Git operation failed. Inspect the checkout and Git configuration locally before retrying.');
    }
  }
  if (!fs.existsSync(resolve(cwd, '.git')) || await git('rev-parse', '--show-toplevel') !== cwd)
    throw Error('Share the Git repository root to inspect its status.');
  const dir = await git('rev-parse', '--absolute-git-dir');
  async function inspect() {
    const s = parseStatus(await git('status', '--porcelain=v2', '--branch', '--ahead-behind',
      '--untracked-files=all', '--ignore-submodules=none', '-z'));
    s.inProgress = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_START', 'rebase-apply',
      'rebase-merge', 'sequencer', 'index.lock'].some(name => fs.existsSync(resolve(dir, name)));
    if (s.head && s.branch !== '(detached)' && s.upstream) {
      const ref = await git('rev-parse', '--symbolic-full-name', '@{upstream}').catch(() => '');
      if (ref) s.target = await git('rev-parse', '--verify', '@{upstream}');
      if (project.write && githubRepo(repository) && ref === 'refs/remotes/origin/' + s.branch &&
          s.branch !== 'HEAD' && s.upstream === 'origin/' + s.branch && oid.test(s.target) &&
          /^[a-zA-Z0-9_][a-zA-Z0-9_./-]*$/.test(s.branch)) {
        const url = await git('remote', 'get-url', '--all', 'origin');
        if (['https://github.com/', 'git@github.com:'].some(prefix =>
          url === prefix + repository || url === prefix + repository + '.git')) {
          s.repository = repository;
          if (publication?.repository === repository && publication.branch === s.branch &&
              await git('remote', 'get-url', '--push', '--all', 'origin') === url)
            s.publish = true;
          const last = fetched.get(cwd);
          if (last?.branch === s.branch && last.target === s.target && last.repository === repository)
            s.fetchedAt = last.at;
        }
      }
    }
    signal.throwIfAborted();
    return s;
  }
  const before = await inspect();
  if (before.branch==='meetup-local') {
    delete before.publish;
    delete before.repository;
  }
  if (op === 'gitStatus') {
    const receipt = reviews.get(cwd);
    if (before.publish && receipt?.commit === before.head && receipt?.expires > Date.now() &&
        receipt.binding === bindingFor(project.id, before))
      return { ...before, committed: receipt.commit, review: receipt.token, subject: receipt.subject };
    return before;
  }
  if (!project.write || args.confirm !== true) throw Error('Reviewed Git access required.');
  validateSync(op, before, args.expected);
  const ref = 'refs/remotes/origin/' + before.branch;
  // The checkout can also be changed outside Meetup while status is being read.
  async function checkRefs() {
    if (await git('symbolic-ref', '-q', 'HEAD') !== 'refs/heads/' + before.branch ||
        await git('rev-parse', '--verify', 'HEAD') !== before.head ||
        await git('rev-parse', '--verify', ref) !== before.target)
      throw Error('Git revisions changed. Refresh Mac Git status.');
  }
  if (before.publish && ['gitFiles', 'gitPreview', 'gitCommit', 'gitRecover', 'gitPush'].includes(op)) {
    return publish({ project, before, op, args, git, command, env, dir, inspect, checkRefs, workspacePaths });
  }
  if (op === 'gitFetch') {
    await checkRefs();
    await git('fetch', '--no-tags', '--no-prune', '--no-recurse-submodules', '--no-write-fetch-head',
      '--no-auto-maintenance', '--refmap=', 'origin', 'refs/heads/' + before.branch + ':' + ref);
  } else {
    if (await git('config', '--default', '', '--get', 'branch.' + before.branch + '.mergeOptions'))
      throw Error('Custom branch merge options require a manual update.');
    await checkRefs();
    await git('merge', '--ff-only', '--no-autostash', '--no-overwrite-ignore', '--no-edit', before.target);
  }
  const after = await inspect();
  if (after.branch !== before.branch || after.repository !== repository ||
      after.head !== (op === 'gitFetch' ? before.head : before.target))
    throw Error('Unexpected Git state after operation. Inspect the Mac checkout.');
  if (op === 'gitFetch') {
    after.fetchedAt = Date.now();
    fetched.set(cwd, { branch: after.branch, repository, target: after.target, at: after.fetchedAt });
  }
  return after;
}

export function selection(paths, eligible, subject) {
  if (!Array.isArray(paths) || !paths.length || paths.length > 50 ||
      new Set(paths).size !== paths.length || paths.some(path => !eligible.has(path)))
    throw Error('Select up to 50 eligible changed files and review again.');
  if (typeof subject !== 'string' || !subject.trim() || subject.length > 120 ||
      /[\x00-\x1f\x7f]|co-authored-by:/i.test(subject))
    throw Error('Enter a single commit subject of up to 120 characters.');
  return JSON.stringify([paths, subject]);
}

async function publish({ project, before, op, args, git, command, env, dir, inspect, checkRefs, workspacePaths }) {
  const { root, id } = project;
  const { branch, head, target } = before;
  const ref = 'refs/heads/' + branch;
  const binding = bindingFor(id, before);
  const prior = reviews.get(root);
  const approved = prior && prior.binding === binding && prior.token === args.review &&
    prior.expires > Date.now();
  // Plumbing commits and the companion's hook-free Git environment must never
  // silently skip a project's normal commit or push checks.
  if (await git('config', '--default', '', '--get', 'core.hooksPath'))
    throw Error('Custom Git hooks require manual publication.');
  const hooks = resolve(root, await git('rev-parse', '--git-common-dir'), 'hooks');
  for (const hook of ['pre-commit', 'prepare-commit-msg', 'commit-msg', 'post-commit', 'pre-push', 'reference-transaction']) {
    if (fs.existsSync(resolve(hooks, hook))) throw Error('Repository hooks require manual publication.');
  }
  if (op === 'gitPush') {
    if (!approved || prior.commit !== head || args.deploymentConfirmed !== true ||
        await git('rev-list', '--parents', '-1', head) !== head + ' ' + target ||
        await git('config', '--bool', '--default', 'false', '--get', 'remote.origin.mirror') !== 'false')
      throw Error('Push requires the reviewed local commit and deployment clearance.');
    reviews.delete(root);
    await pushReviewed(git, async () => {
      validateSync('gitPush', await inspect(), before);
      await checkRefs();
    }, before);
    const after = await inspect();
    if (after.head !== head || after.branch !== branch || after.repository !== before.repository)
      throw Error('Remote verified but checkout changed. Refresh status.');
    return { ...after, verified: head };
  }
  const eligible = new Set(workspacePaths(project).filter(path =>
    !/[\\\u202a-\u202e\u2066-\u2069]/i.test(path) && !/(^|\/)meetup-local(\/|$)/i.test(path)));
  if (op === 'gitRecover') {
    if (await git('rev-list', '--parents', '-1', head) !== head + ' ' + target)
      throw Error('Only one direct child of the upstream commit can be reviewed.');
    const names = (await git('diff','--no-renames','--name-only','-z',target,head,'--')).split('\0').filter(Boolean);
    const subject = await git('log','-1','--format=%s',head);
    selection(names,eligible,subject);
    if (await git('log','-1','--format=%b',head)) throw Error('Review commits with a body locally.');
    const diff = await git('diff','--no-color','--no-ext-diff','--no-textconv','--no-renames','--full-index',target,head,'--');
    if (!diff || Buffer.byteLength(diff)>300000 || /^(Binary files |GIT binary patch|(?:old |new |new file |deleted file )?mode (120000|160000))|\uFFFD/m.test(diff))
      throw Error('Review this commit locally.');
    await checkRefs();
    const token = randomUUID();
    reviews.set(root,{token,commit:head,subject,binding,expires:Date.now()+600000});
    return {...before,review:token,committed:head,subject,commitDiff:diff};
  }
  const paths = (await git('diff', '--no-ext-diff', '--no-textconv', '--name-only', '--diff-filter=M',
    '-z', head, '--') + await git('ls-files', '--others', '--exclude-standard', '-z'))
    .split('\0').filter(path => eligible.has(path));
  if (op === 'gitFiles') return { ...before, paths };
  const choice = selection(args.paths, new Set(paths), args.subject);
  const add = ['--literal-pathspecs', 'add', '--', ...args.paths];
  if (op === 'gitPreview') {
    const index = resolve(dir, 'meetup-review-' + randomUUID());
    const isolated = (...params) => command({ ...env, GIT_INDEX_FILE: index }, ...params);
    try {
      await isolated('read-tree', head);
      await isolated(...add);
      const tree = await isolated('write-tree');
      const names = (await git('diff', '--no-renames', '--name-only', '-z', head, tree, '--')).split('\0').filter(Boolean);
      const diff = await git('diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames',
        '--full-index', head, tree, '--');
      if (!oid.test(tree) || names.length !== args.paths.length || names.some(n => !args.paths.includes(n)) ||
          !diff || Buffer.byteLength(diff) > 300000 || /^(Binary files |GIT binary patch|(?:old |new |new file |deleted file )?mode (120000|160000))|\uFFFD/m.test(diff))
        throw Error('Review requires a complete text diff of the selected files.');
      await checkRefs();
      if (args.checkpoint) {
        for (const {name,body} of args.checkpoint) {
          const value=await git('cat-file','blob',tree+':'+name);
          if(value !== body) throw Error('Staged source differs from the verified draft.');
        }
      }
      const token = randomUUID();
      reviews.set(root, { token, binding, choice, tree, expires: Date.now() + 600000 });
      return { ...before, diff, review: token };
    } finally {
      fs.rmSync(index, { force: true });
    }
  }
  if (op !== 'gitCommit' || !approved || prior.choice !== choice)
    throw Error('Missing, changed or expired review. Preview again.');
  reviews.delete(root);
  await checkRefs();
  // Hold Git's index lock while preparing the exact reviewed tree. Leave
  // the real index untouched if files or the parent changed during review.
  const index = resolve(dir, 'index');
  const lock = index + '.lock';
  const locked = (...params) => command({ ...env, GIT_INDEX_FILE: lock }, ...params);
  try {
    fs.copyFileSync(index, lock, fs.constants.COPYFILE_EXCL);
  } catch {
    throw Error('Cannot lock the Mac index. Inspect the checkout.');
  }
  let commit, installed = false;
  try {
    if (await locked('write-tree') !== await git('rev-parse', head + '^{tree}'))
      throw Error('Index changed. Inspect staged files before reviewing again.');
    await locked(...add);
    if (await locked('write-tree') !== prior.tree)
      throw Error('Content changed. No commit made. Preview again.');
    commit = await git('commit-tree', prior.tree, '-p', head, '-m', args.subject);
    if (!oid.test(commit)) throw Error('Invalid commit result.');
    await checkRefs();
    await git('update-ref', '-m', 'commit: ' + args.subject, ref, commit, head);
    try {
      fs.renameSync(lock, index);
    } catch {
      throw Error('Commit created but index update failed. Inspect the Mac index before continuing.');
    }
    installed = true;
  } finally {
    if (!installed) fs.rmSync(lock, { force: true });
  }
  const after = await inspect();
  if (after.head !== commit || after.branch !== branch || after.target !== target || !after.publish)
    throw Error('Commit created but checkout changed. Inspect the Mac.');
  const token = randomUUID();
  reviews.set(root, { token, commit, subject: args.subject, binding: bindingFor(id, after),
    expires: Date.now() + 600000 });
  return { ...after, review: token, committed: commit, subject: args.subject };
}

export async function pushReviewed(git, checkRefs, { branch, head, target }) {
  const ref = 'refs/heads/' + branch;
  const remote = () => git('ls-remote', '--exit-code', '--refs', 'origin', ref);
  if (await remote() !== target + '\t' + ref) throw Error('GitHub branch changed. Fetch and review again.');
  await checkRefs();
  try {
    await git('push', '--no-follow-tags', '--recurse-submodules=no', 'origin', head + ':' + ref);
    if (await remote() !== head + '\t' + ref) throw Error();
  } catch {
    throw Error('Push unverified. Check GitHub and the Mac before retrying.');
  }
}

// A local pin AND explicit project opt-in are required. No staging of
// pre-existing changes. Reuse the same index, hook and remote protections.
export async function checkpoint(project,share,batch,mode,signal,inventory,before){
  if (!share.trusted || !share.gitPublish || !['commit','push-approved'].includes(mode) ||
      mode!==share.gitPublish.milestones || !before?.publish || before.staged || before.unstaged ||
      before.conflicts || before.untracked || before.inProgress || before.ahead!==0 || before.behind!==0)
    throw Error('Automatic publication needs a locally authorized clean, synchronized branch.');
  const call=(op,args={})=>macGit(project,share.gitSync,op,args,signal,share.gitPublish,inventory);
  const paths=batch.changes.map(c=>c.name);
  const args={confirm:true,expected:before,paths,subject:'Save verified workspace changes'};
  const files=await call('gitFiles',args);
  if(files.paths.length!==paths.length || files.paths.some(p=>!paths.includes(p)) ||
      files.unstaged+files.untracked!==paths.length) throw Error('Unexpected checkout changes. Inspect Git.');
  const {review}=await call('gitPreview',{...args,checkpoint:batch.changes});
  const commit=await call('gitCommit',{...args,review});
  if(mode==='commit')return {commit:commit.head};
  try {
    const push=await call('gitPush',{confirm:true,expected:commit,review:commit.review,deploymentConfirmed:true});
    return {commit:commit.head,pushed:push.verified};
  } catch(error) {
    return {commit:commit.head,pushed:false,gitWarning:'Local commit saved. Push unconfirmed. '+error.message};
  }
}
