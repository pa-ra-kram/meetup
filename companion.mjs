// Run from an installed copy. The workstation config is private and local:
// neither project paths nor executable commands are accepted over the wire.
import fs from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { data, run } from './providers.mjs';
import { validShare } from './bridge.mjs';
import { fileAction, folder, mcp } from './tools.mjs';
import {
  applyPatch,
  copyProject,
  draftStatus,
  gitReview,
  proposedFiles,
  referenced,
  runCheck,
  snapshotId,
  workspacePaths,
} from './workspace.mjs';

const cadReads = ['list_documents', 'get_objects', 'get_object'];
export async function cadCatalog(config) {
  if (!config.freecad) return [];
  const c = { name: 'freecad', command: config.freecad, args: [] };
  await mcp(c, '', () => {});
  return c.tools
    .filter((t) => cadReads.includes(t.name))
    .map((t) => ({
      name: t.name,
      inputSchema: t.inputSchema,
      annotations: { readOnlyHint: true },
      description: 'Read FreeCAD on the paired Mac. Text only. ' + (t.description || '').slice(0, 225),
    }));
}

export function sharesFor(config) {
  return Object.entries(config.shares).map(([name, share]) => {
    if (!validShare(name) || !share.path || folder(share.path) !== share.path)
      throw Error('Invalid local folder: ' + name);
    return { name, write: share.write === true, freecad: share.freecad === true };
  });
}

export async function execute(config, job, signal, progress, infer = run) {
  const { op, root, args, project: id } = job;
  const name = root.slice(4);
  if (root !== 'mac:' + name || !validShare(name) || !Object.hasOwn(config.shares, name))
    throw Error('Unknown Mac folder.');
  const share = config.shares[name];
  if (!share.path || folder(share.path) !== share.path) throw Error('Mac folder moved.');
  const project = { id, root: share.path, write: share.write === true && job.write === true };
  if (!project.write && (['apply', 'check', 'cad'].includes(op) || args.mode === 'build'))
    throw Error('This Mac folder is read only.');
  signal.throwIfAborted();

  // Only workstation-produced patches may become drafts or be written back.
  // Receipts are bound to the local checkout, project and exact edit bytes.
  const receipts = join(data, 'receipts');
  const receipt = (batch) =>
    join(
      receipts,
      createHash('sha256')
        .update(JSON.stringify([project.root, id, root, batch.changes]))
        .digest('hex'),
    );
  let batch;
  if (args.batch) {
    if (args.batch.project !== id || args.batch.root !== root || !fs.existsSync(receipt(args.batch)))
      throw Error('Mac proposal unavailable. Generate a new change.');
    batch = { ...args.batch, root: project.root };
  }
  if (op === 'inventory') return workspacePaths(project);
  if (op === 'refs') return referenced(project, args.text, batch);
  if (op === 'gitReview') return gitReview(project);
  if (op === 'read' && ['files.read', 'files.list'].includes(args.tool)) {
    const names = workspacePaths(project);
    if (args.tool === 'files.read') {
      if (!names.includes(args.args.path))
        throw Error('Choose an eligible relative file from the workspace.');
      return fileAction(project, args);
    }
    const prefix = args.args.path ? args.args.path.replace(/\/$/, '') + '/' : '';
    return [
      ...new Set(
        names.filter((n) => n.startsWith(prefix)).map((n) => n.slice(prefix.length).replace(/\/.*$/, '/')),
      ),
    ]
      .slice(0, 500)
      .join('\n');
  }
  if (op === 'cad' && config.freecad && share.freecad === true && cadReads.includes(args.name)) {
    const fields =
      args.name === 'list_documents' ? {} : { doc_name: args.input.doc_name, include_screenshot: false };
    if (args.name === 'get_object') fields.obj_name = args.input.obj_name;
    return mcp({ name: 'freecad', command: config.freecad, args: [] }, '', () => {}, {
      request: { tool: 'freecad.' + args.name, args: fields },
    });
  }
  if (op === 'status' && batch) return draftStatus(project, batch, args.report, args.reverse);
  if (op === 'apply' && batch) {
    applyPatch(project, batch, args.reverse === true);
    return {};
  }
  if (op === 'check') return runCheck(project, batch, args.command, signal, args.applied);
  if (op !== 'turn' && op !== 'prepare') throw Error('Unknown Mac operation.');
  const work = copyProject(project, batch);
  try {
    const snapshot = snapshotId(work.initial);
    if (op === 'prepare') return { snapshot, paths: work.paths };
    if (snapshot !== args.snapshot) throw Error('Mac files changed. Start this turn again.');
    if (!['build', 'plan'].includes(args.mode) || !['claude', 'chatgpt', 'gemini'].includes(args.by))
      throw Error('Unsupported Mac turn.');
    const choices = { models: { [args.by]: args.model }, effort: { [args.by]: args.effort } };
    for (const value of [args.model, args.effort])
      if (value && (typeof value !== 'string' || !/^[a-z0-9][a-z0-9._:/\[\]-]{0,127}$/i.test(value)))
        throw Error('Invalid Mac model selection.');
    const result = await infer(args.by, args.prompt, choices, args.images, signal, (text) => progress(text), {
      mode: args.mode,
      dir: work.dir,
      hasChanges: () => work.changed(),
      delegation: false,
      activity: (line) => progress(undefined, line),
    });
    signal.throwIfAborted();
    if (args.mode === 'plan') return { result };
    const patch = { ...work.changes(), root, project: id };
    if (patch.changes.length) {
      fs.mkdirSync(receipts, { recursive: true, mode: 0o700 });
      fs.writeFileSync(receipt(patch), '', { mode: 0o600 });
    }
    return {
      result,
      patch,
      baseSnapshot: snapshotId(work.base),
      sourceSnapshot: snapshotId(proposedFiles(work.base, patch)),
    };
  } finally {
    work.clean();
  }
}

export async function serve(config) {
  if (!/^https:\/\/[a-z0-9.-]+(:[0-9]+)?$/.test(config.origin) || !/^[a-f0-9]{64}$/.test(config.token))
    throw Error('Invalid workstation pairing.');
  fs.mkdirSync(join(data, 'work'), { recursive: true, mode: 0o700 });
  const shares = sharesFor(config);
  const tools = await cadCatalog(config).catch(() => {
    console.error('FreeCAD catalog unavailable');
    return [];
  });
  async function exchange(body) {
    const response = await fetch(config.origin + '/companion/v1', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(body.kind === 'poll' ? 21000 : 12000),
      headers: { origin: config.origin, 'content-type': 'application/json', 'x-meetup-device': config.token },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw Error('Companion request failed (' + response.status + ')');
    return response.json();
  }
  const running = new Set();
  async function handle(job) {
    const controller = new AbortController();
    let text,
      activity,
      updating = false;
    const beat = setInterval(async () => {
      if (updating) return;
      updating = true;
      const update = { kind: 'progress', id: job.id, text, activity };
      text = activity = undefined;
      try {
        if ((await exchange(update)).cancel) controller.abort();
      } catch {
        controller.abort();
      } finally {
        updating = false;
      }
    }, 1500);
    const reply = { kind: 'result', id: job.id };
    try {
      reply.value = await execute(config, job, controller.signal, (value, line) => {
        if (value !== undefined) text = value.slice(0, 200000);
        if (line) activity = line.slice(0, 500);
      });
    } catch (e) {
      reply.error = String(e.message).slice(0, 700);
    } finally {
      clearInterval(beat);
    }
    // A failed response is never an instruction to run the operation again.
    await exchange(reply);
  }
  let retry = 1000;
  for (;;) {
    try {
      if (running.size >= 2) await Promise.race(running);
      const job = await exchange({ kind: 'poll', shares, tools });
      retry = 1000;
      if (!job.id) continue;
      const task = handle(job)
        .catch(() => console.error('Mac result delivery interrupted'))
        .finally(() => running.delete(task));
      running.add(task);
    } catch {
      if (retry === 1000) console.error('Meetup unavailable. Reconnecting.');
      await delay(retry);
      retry = Math.min(30000, retry * 2);
    }
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  process.umask(0o077);
  const file = join(data, 'pairing.json');
  const st = fs.lstatSync(file);
  if (!st.isFile() || st.uid !== process.getuid() || st.mode & 0o077 || st.nlink !== 1)
    throw Error('Protect pairing.json.');
  await serve(JSON.parse(fs.readFileSync(file, 'utf8')));
}
