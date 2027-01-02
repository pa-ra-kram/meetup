import {openWorktree} from './worktrees.mjs';
import fs from 'node:fs';
import { join, dirname } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { createHash, randomUUID } from 'node:crypto';
import { createTwoFilesPatch } from 'diff';
import { folder, allowed, fileAction } from './tools.mjs';
import { data } from './providers.mjs';

const exclude =
  /^(dist|build|coverage|vendor|target|out|__pycache__|venv|Pods|DerivedData|private|tokens?|auth|passwords?|.*\.env|.*\.min\.(js|css))$|(?:^|[._-])(?:secret|credential|token|key)s?(?:[._-]|$)|[\x00-\x1f]/i;
function safe(name) {
  return allowed(name) && !exclude.test(name);
}
export function indexFiles(root, plain=false) {
  if (fs.realpathSync(root) !== root) throw Error('Project path changed. Select the folder again.');
  let parent = root;
  while (!fs.existsSync(join(parent, '.git')) && parent !== dirname(parent)) parent = dirname(parent);
  if (!plain && fs.existsSync(join(parent, '.git'))) {
    const paths = execFileSync(
      'git',
      [
        '-c',
        'core.fsmonitor=false',
        '-C',
        root,
        'ls-files',
        '--cached',
        '--others',
        '--exclude-standard',
        '-z',
        '--',
        '.',
      ],
      { encoding: 'utf8', timeout: 8000, maxBuffer: 4000000, stdio: ['ignore', 'pipe', 'ignore'] },
    ).split('\0');
    if (paths.length > 20001) throw Error('Select a smaller project folder.');
    return [...new Set(paths.filter((p) => p && p.split('/').every(safe)))].filter((p) => {
      let dest = root;
      for (const part of p.split('/')) {
        dest = join(dest, part);
        if (fs.lstatSync(dest, { throwIfNoEntry: false })?.isSymbolicLink()) return false;
      }
      return fs.lstatSync(dest, { throwIfNoEntry: false })?.isFile();
    });
  }

  const list = [];
  let count = 0;
  function walk(rel) {
    if (rel.split('/').length > 24) throw Error('Choose a shallower folder.');
    for (const d of fs.readdirSync(join(root, rel), { withFileTypes: true })) {
      if (++count > 20000) throw Error('Select a smaller project folder.');
      if (!safe(d.name) || d.isSymbolicLink()) continue;
      const path = rel + d.name;
      if (d.isDirectory()) walk(path + '/');
      else if (d.isFile()) list.push(path);
    }
  }
  walk('');
  return list;
}
export function referenced(project, text, draft) {
  if (!project?.root || !/(?:^|\s)#[\w-]/.test(text)) return [];
  const root = folder(project.root);
  if (root !== project.root) throw Error('Select the original project folder.');
  const names = new Set();
  const proposed = new Map(draft?.changes.map((c) => [c.name, c.body]));
  const files = [...new Set([...indexFiles(root), ...proposed.keys()])];
  for (const match of text.matchAll(/(?:^|\s)#([\w./-]+)/g)) {
    const part = match[1].replace(/\.$/, '');
    const selected = files.filter((f) => (part.endsWith('/') ? f.startsWith(part) : f === part));
    if (!selected.length && /[./]/.test(part)) throw Error('No accessible match for #' + part);
    for (const item of selected) names.add(item);
  }
  if (names.size > 25) throw Error('Reference up to 25 files at once.');
  let bytes = 0;
  return [...names].map((name) => {
    const text = proposed.get(name) ?? fileAction(project, { tool: 'files.read', args: { path: name } });
    if ((bytes += Buffer.byteLength(text)) > 200000) throw Error('Referenced files exceed 200 KB.');
    return { name, text, ref: true };
  });
}
export function workspacePaths(project) {
  const root = folder(project?.root);
  if (!root || project.root !== root) throw Error('Select the original project folder.');
  return [...readTree(root).keys()];
}
export function readTree(root, plain=false) {
  const files = new Map();
  let size = 0;
  for (const name of indexFiles(root,plain)) {
    const f = join(root, name),
      st = fs.lstatSync(f);
    if (!st.isFile() || st.nlink !== 1 || st.size > 120000) continue;
    let body;
    try {
      body = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(fs.readFileSync(f));
    } catch {
      continue;
    }
    if (body.includes('\0')) continue;
    if ((size += st.size) > 20000000 || files.size >= 2500)
      throw Error('Workspace copy exceeds 20 MB or 2500 text files. Choose a smaller folder.');
    files.set(name, body);
  }
  return files;
}
// Hash the same filtered source bytes that the checks and reviewers receive.
export function snapshotId(files) {
  const hash = createHash('sha256');
  for (const name of [...files.keys()].sort()) hash.update(JSON.stringify([name, files.get(name)]));
  return hash.digest('hex');
}
export function proposedFiles(base, batch, reverse = false) {
  const files = new Map(base);
  for (const change of batch.changes) {
    const from = reverse ? change.body : change.old,
      to = reverse ? change.old : change.body;
    if ((files.get(change.name) ?? null) !== from)
      throw Error(change.name + ' changed since the checkpoint. No files were written.');
    files.set(change.name, to);
  }
  return files;
}
// Lets the UI warn before Apply, without weakening applyPatch's own authoritative check.
export function draftStatus(project, batch, report, reverse = false) {
  const root = folder(project?.root);
  if (!root || root !== project.root) throw Error('Select the original project folder.');
  if (reverse) {
    // Undo only touches the batch's own files, so check those directly instead of
    // scanning the whole workspace (which can fail on unrelated size/count limits).
    for (const change of batch.changes) {
      const path = relativeTarget(root, change.name);
      const st = fs.lstatSync(path, { throwIfNoEntry: false });
      const body = !st ? null : st.isFile() && st.nlink === 1 && st.size <= 120000 ? fs.readFileSync(path, 'utf8') : undefined;
      if (body !== change.body) return { conflict: change.name + ' changed since the checkpoint. No files were written.' };
    }
    return { conflict: undefined };
  }
  let proposed, conflict;
  try {
    proposed = proposedFiles(readTree(root), batch, reverse);
  } catch (e) {
    conflict = e.message;
  }
  const snapshot = conflict ? undefined : snapshotId(proposed);
  const verified = !!report?.ok && report.command === 'verify' && !!report.snapshot;
  return {
    conflict,
    snapshot,
    stale: !conflict && (!verified || report.snapshot !== snapshot),
    drifted: !conflict && verified && report.snapshot !== snapshot,
  };
}
const instance=randomUUID();
export function copyProject(project, draft, source, slot, parallel=false) {
  const root = folder(project?.root);
  if (!root || root !== project.root) throw Error('Choose the original project folder first.');
  const before = source ?? readTree(root);
  // Same absolute path for CLI resume, freshly populated on every turn.
  // Never adopt or remove a pre-existing directory.
  const stable=slot && join(data,'work','slot-'+createHash('sha256').update(JSON.stringify([instance,root,slot])).digest('hex'));
  if(stable) fs.mkdirSync(stable,{mode:0o700});
  const container=fs.realpathSync(stable || fs.mkdtempSync(join(data,'work/project-')));
  const clean = () => fs.rmSync(container, { recursive: true, force: true });
  try {
    const tree=parallel?openWorktree(container):undefined;
    const dir=tree?.dir||container;
    for (const [name, body] of before) {
      fs.mkdirSync(dirname(join(dir, name)), { recursive: true });
      fs.writeFileSync(join(dir, name), body, { flag: 'wx' });
    }
    if (draft) {
      if (draft.root !== root || draft.project !== project.id)
        throw Error('Draft belongs to another project.');
      writeChanges({ ...draft, root: dir }, false);
    }
    const initial = draft ? readTree(dir,parallel) : before;
    tree?.checkpoint();
    return {
      dir,
      base: before,
      initial,
      paths: [...initial.keys()],
      clean,
      changed() {
        if (!parallel && fs.existsSync(join(dir, '.git'))) throw Error('Unexpected repository inside project copy.');
        // Do not invoke Git after the writer could have modified its config.
        const after = readTree(dir,true);
        return after.size !== initial.size || [...after].some(([path, text]) => initial.get(path) !== text);
      },
      changes() {
        if (!parallel && fs.existsSync(join(dir, '.git'))) throw Error('Unexpected repository inside project copy.');
        // Do not invoke Git after the writer could have modified its config.
        const after = readTree(dir,true);
        // Revisions are cumulative against the checkout, not the previous draft.
        if (
          draft &&
          after.size === initial.size &&
          [...after].every(([name, text]) => initial.get(name) === text)
        )
          return { root, changes: [] };
        const changes = [];
        for (const [name, body] of after) {
          const old = before.get(name) ?? null;
          if (old === body) continue;
          changes.push({ name, old, body });
        }
        if (changes.length > 100 || Buffer.byteLength(JSON.stringify(changes)) > 2000000)
          throw Error('Patch exceeds 100 files or 2 MB. Split the task.');
        const missing = [...initial.keys()].some((name) => !after.has(name));
        const truncated = changes.some(
          (c) =>
            c.old?.trim() && (!c.body.trim() || (c.old.length > 500 && c.body.length < c.old.length / 2)),
        );
        const needsReview = missing
          ? 'Some files disappeared from the copy. Deletions are excluded. Check the remaining changes.'
          : truncated
            ? 'A file was emptied or substantially shortened. Review the changes first.'
            : undefined;
        return { root, changes, needsReview };
      },
    };
  } catch (e) {
    clean();
    throw e;
  }
}
function relativeTarget(root, name) {
  if (!name.split('/').every(allowed)) throw Error('Blocked path.');
  let path = root;
  for (const part of name.split('/')) {
    path = join(path, part);
    const st = fs.lstatSync(path, { throwIfNoEntry: false });
    if (st?.isSymbolicLink()) throw Error('Symlinks are not supported.');
  }
  return path;
}
// Classify an interrupted write by checking every affected file, including
// newly created files that should be absent after undo. Never replay a write.
export function inspectWrite(project, batch) {
  if (!batch?.changes?.length || project.id!==batch.project || !project.root ||
      folder(project.root)!==batch.root || project.root!==batch.root) throw Error('Project changed.');
  let original = true, applied = true;
  for (const change of batch.changes) {
    const path = relativeTarget(batch.root,change.name);
    const current = fs.lstatSync(path,{throwIfNoEntry:false})
      ? fileAction(project,{tool:'files.read',args:{path:change.name}}) : null;
    original &&= current === change.old;
    applied &&= current === change.body;
  }
  return applied ? 'applied' : original ? 'original' : 'mixed';
}

export function showPatch(batch, reverse = false) {
  return batch.changes
    .map((c) => {
      const from = reverse ? c.body : c.old,
        to = reverse ? c.old : c.body;
      return createTwoFilesPatch(
        from === null ? '/dev/null' : c.name,
        to === null ? '/dev/null' : c.name,
        from ?? '',
        to ?? '',
      );
    })
    .join('\n');
}
export function applyPatch(project, batch, reverse = false, report) {
  if (!project?.write || !batch || folder(project.root) !== batch.root)
    throw Error('Original writable project required.');
  if (!reverse && project.autoCheck) {
    if (!report?.ok || report.command !== 'verify' || !report.snapshot)
      throw Error('Run the combined tests and build successfully before applying.');
    if (snapshotId(proposedFiles(readTree(project.root), batch)) !== report.snapshot)
      throw Error('Project files changed since verification. Run the tests and build again.');
  }
  writeChanges(batch, reverse);
}
function writeChanges(batch, reverse) {
  const writes = batch.changes.map((c) => {
    const path = relativeTarget(batch.root, c.name);
    const st = fs.lstatSync(path, { throwIfNoEntry: false });
    if (st && (!st.isFile() || st.nlink !== 1 || st.size > 120000))
      throw Error('Unsupported file: ' + c.name);
    const original = st ? fs.readFileSync(path, 'utf8') : null;
    if (original !== (reverse ? c.body : c.old))
      throw Error(c.name + ' changed since the checkpoint. No files were written.');
    return { path, original, next: reverse ? c.old : c.body, mode: st?.mode & 0o777 };
  });
  function put({ path, mode }, content) {
    if (content === null) return fs.unlinkSync(path);
    fs.mkdirSync(dirname(path), { recursive: true });
    const tmp = path + '.meetup-' + randomUUID();
    try {
      fs.writeFileSync(tmp, content, { mode: mode || 0o600, flag: 'wx' });
      if (mode) fs.chmodSync(tmp, mode);
      fs.renameSync(tmp, path);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }
  const done = [];
  try {
    for (const w of writes) {
      put(w, w.next);
      done.unshift(w);
    }
  } catch (e) {
    for (const w of done) {
      try { put(w, w.original); }
      catch { throw Object.assign(Error('Rollback incomplete. Check the saved diff and project files.'),{uncertain:true}); }
    }
    throw e;
  }
}
export function gitReview(project) {
  const root = folder(project?.root);
  if (!root || root !== project.root) throw Error('Select the original project folder.');
  const git = (...args) =>
    execFileSync('git', ['-c', 'core.fsmonitor=false', '-C', root, ...args], {
      encoding: 'utf8',
      maxBuffer: 300000,
      timeout: 8000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  if (fs.realpathSync(git('rev-parse', '--show-toplevel').trim()) !== root)
    throw Error('Choose the repository root.');
  const names = git('diff', '--no-ext-diff', '--name-only', '-z', 'HEAD', '--')
    .split('\0')
    .filter((n) => n && n.split('/').every(safe));
  if (!names.length) throw Error('No eligible tracked changes relative to HEAD.');
  const diff = git('--literal-pathspecs', 'diff', '--no-ext-diff', '--no-textconv', 'HEAD', '--', ...names);
  return { name: 'review.diff', text: diff };
}
const commands = {
  node: ['node', '--test'],
  npm: ['npm', 'test', '--offline'],
  build: ['npm', 'run', 'build', '--offline'],
  python: ['python3', '-m', 'unittest', 'discover'],
};

// Never expose a writable link back to the installed packages or pass them to a provider.
async function copyDependencies(root, home) {
  const src = join(root, 'node_modules');
  const st = fs.lstatSync(src, { throwIfNoEntry: false });
  if (!st) return false;
  if (!st.isDirectory()) throw Error('Use a local node_modules directory for checks.');
  await fs.promises.cp(src, join(home, 'node_modules'), {
    recursive: true,
    verbatimSymlinks: true,
    mode: fs.constants.COPYFILE_FICLONE,
    filter(path) {
      const item = fs.lstatSync(path);
      if (!item.isSymbolicLink()) return item.isDirectory() || item.isFile();
      const target = fs.readlinkSync(path);
      return !target.startsWith('/') && join(dirname(path), target).startsWith(src + '/');
    },
  });
  return true;
}

async function checkPort() {
  const socket = createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise((resolve) => socket.close(resolve));
  return port;
}

async function executeCheck(command, home, port, signal, custom, internalBuild = false) {
  const profile = `(version 1)
 (deny default)
 (allow process-exec process-fork sysctl-read mach-lookup file-read-metadata)
 (allow file-read* (literal "/") (subpath "/usr") (subpath "/System") (subpath "/Library")
   (subpath "/opt/homebrew/Cellar") (subpath "/opt/homebrew/bin") (subpath "/bin")
   (subpath "/dev") (subpath "/private/etc") (subpath ${JSON.stringify(dirname(dirname(process.execPath)))}))
 (allow file-read* file-write* (subpath ${JSON.stringify(home)}) (literal "/dev/null"))
 ${
   port
     ? `(allow network-bind network-inbound (local ip "localhost:${port}"))
 (allow network-outbound (remote ip "localhost:${port}"))`
     : ''
 }`;
  signal?.throwIfAborted();
  const args = custom ?? commands[command];
  const child = spawn('/usr/bin/sandbox-exec', ['-p', profile, '/usr/bin/env', ...args], {
    cwd: home,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      PATH: [
        dirname(process.execPath),
        '/opt/homebrew/bin',
        '/usr/local/bin',
        '/Library/Developer/CommandLineTools/usr/bin',
        '/usr/bin',
        '/bin',
      ].join(':'),
      HOME: home,
      TMPDIR: home,
      MEETUP_HOME: join(home, '.test-data'),
      CI: '1',
      ...(internalBuild && command === 'build' ? { MEETUP_INTERNAL: '1' } : {}),
      GIT_CONFIG_NOSYSTEM: '1',
      npm_config_offline: 'true',
      ...(port ? { MEETUP_TEST_PORT: String(port) } : {}),
    },
  });
  let output = '',
    reason = '';
  function stop(message) {
    reason = message;
    if (child.pid)
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {}
  }
  const abort = () => stop('Stopped');
  signal?.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(() => stop('Timed out after 90 seconds'), 90000);
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
      output += chunk;
      if (output.length > 24000)
        output = output.slice(0, 8000) + '\n[output shortened]\n' + output.slice(-14000);
    });
  }
  try {
    const [exitCode, killed] = await once(child, 'close');
    const ok = exitCode === 0 && !reason;
    return {
      command,
      ok,
      exitCode,
      text:
        (ok ? 'Passed: ' : 'Failed: ') +
        args.join(' ') +
        ' (' +
        (reason || killed || 'exit ' + exitCode) +
        ')\n' +
        output.replaceAll(home, '<workspace>').replaceAll(encodeURI(home), '<workspace>').trim(),
    };
  } finally {
    signal?.removeEventListener('abort', abort);
    clearTimeout(timeout);
  }
}

// Direct argv only. No shell interpolation, host environment, network or write-back.
export function commandArgs(line) {
  if(typeof line!=='string'||line.length>500||!/^[a-zA-Z0-9_./:@= +,-]+$/.test(line))
    throw Error('Use a single command without shell syntax.');
  const args=line.trim().split(/ +/);
  if(args.some(s=>s.startsWith('/')||s.split('/').includes('..')))throw Error('Use relative paths.');
  const [bin,cmd,name]=args;
  if(bin==='node' && (['--test','--check','-c'].includes(cmd) || /^[\w./-]+\.(mjs|cjs|js)$/.test(cmd)&&!cmd.startsWith('-')))return args;
  if(bin==='npm' && (cmd==='test'||(cmd==='run'&&/^[a-zA-Z0-9][\w.:-]*$/.test(name||''))) &&
      args.slice(cmd==='test'?2:3).every((s,i)=>i?s!=='--':s==='--'))return args;
  if(bin==='python3'&&((cmd==='-m'&&['unittest','compileall','py_compile'].includes(name))||
      (/^[\w./-]+\.py$/.test(cmd)&&!cmd.startsWith('-'))))return args;
  throw Error('Choose node, npm test, npm run <script>, python3 <file> or python3 -m unittest.');
}
export async function consoleRun(project,batch,line,signal) {
  if(!project?.write||process.platform!=='darwin')throw Error('Requires a writable Mac workspace.');
  const args=commandArgs(line);
  const copy=copyProject(project,batch);
  try{
    const snapshot=snapshotId(copy.initial);
    if(args[0]!=='python3')await copyDependencies(project.root,copy.dir);
    const {ok,exitCode,text}=await executeCheck('console',copy.dir,undefined,signal,args);
    return {ok,exitCode,text,snapshot};
  }finally{copy.clean()}
}

export function inspectSource(project,batch,name) {
  if(!project?.root||folder(project.root)!==project.root)throw Error('Choose an available workspace.');
  const base=readTree(project.root);
  const files=batch?proposedFiles(base,batch):base;
  if(!files.has(name))throw Error('Choose an eligible text file.');
  return {name,text:files.get(name),before:base.get(name),snapshot:snapshotId(files)};
}

export async function runCheck(project, batch, command, signal, applied = false, onVerified, source, internalBuild = false) {
  const selected = command === 'verify' ? ['npm', 'build'] : [command];
  if (
    typeof command !== 'string' ||
    !selected.every((key) => Object.hasOwn(commands, key)) ||
    process.platform !== 'darwin'
  )
    throw Error('Unsupported check.');
  const work = copyProject(project, undefined, source);
  try {
    if (batch && applied) {
      const snapshot = readTree(work.dir);
      for (const c of batch.changes)
        if (snapshot.get(c.name) !== c.body)
          throw Error(c.name + ' changed since apply. Run project checks instead.');
    } else if (batch) writeChanges({ ...batch, root: work.dir }, false);
    const snapshot = snapshotId(readTree(work.dir));
    const dependencies = command !== 'python' && (await copyDependencies(project.root, work.dir));
    const runs = [];
    for (const key of selected) {
      const port = ['node', 'npm'].includes(key) ? await checkPort() : undefined;
      runs.push(await executeCheck(key, work.dir, port, signal, undefined, internalBuild));
      if (signal?.aborted) break;
      if (runs.at(-1).ok && snapshotId(readTree(work.dir, true)) !== snapshot) {
        runs.at(-1).ok = false;
        runs.at(-1).text += '\nSource changed during ' + key + '. Verification invalidated.';
        break;
      }
    }
    const ok = runs.length === selected.length && runs.every((r) => r.ok) && !signal?.aborted;
    if (ok && onVerified) onVerified(join(work.dir, 'dist'), snapshot);
    return {
      ok,
      snapshot,
      dependencies,
      runs: runs.map(({ text, ...result }) => result),
      text: runs.map((r) => r.text).join('\n\n'),
    };
  } finally {
    work.clean();
  }
}
