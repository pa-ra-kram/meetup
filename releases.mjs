import fs from 'node:fs';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { copyProject, runCheck, snapshotId, workspacePaths, showPatch } from './workspace.mjs';
import { data } from './providers.mjs';

const manifest = join(data, 'release.json');
const fingerprint = (bytes) => createHash('sha256').update(bytes).digest('hex');
const assets = ['app.js', 'app.css', 'index.html', 'icon.svg'];

function inventory(root, overlay = new Map()) {
  const paths = [...new Set([...workspacePaths({ root }), ...overlay.keys()])].sort();
  if (!['server.mjs', 'package.json', 'src/app.tsx', 'build.mjs'].every((name) => paths.includes(name)))
    throw Error('Missing required Meetup source. Check the workspace file limits.');
  const entries = Object.fromEntries(
    paths.map((name) => [name, fingerprint(overlay.get(name) ?? fs.readFileSync(join(root, name)))]),
  );
  const lock = join(root, 'package-lock.json');
  if (fs.existsSync(lock)) entries['package-lock.json'] = fingerprint(fs.readFileSync(lock));
  return entries;
}

export function previewRelease(root, batch) {
  // Pin the exact post-apply inventory, including newly created files.
  const overlay = new Map(batch?.changes.map(c => [c.name, c.body]));
  const files = inventory(root, overlay);
  const installed = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  if (installed.root !== root || installed.id !== process.env.MEETUP_RELEASE)
    throw Error('Installed version changed. Reload Meetup.');
  const changed = [...new Set([...Object.keys(files), ...Object.keys(installed.files)])].filter(
    (name) => files[name] !== installed.files[name],
  );
  const changes = changed
    .filter((name) => name !== 'package-lock.json')
    .map((name) => ({
      name,
      old: Object.hasOwn(installed.files, name)
        ? fs.readFileSync(join(data, 'releases', installed.id, name), 'utf8')
        : null,
      body: Object.hasOwn(files, name) ? overlay.get(name) ?? fs.readFileSync(join(root, name), 'utf8') : null,
    }));
  const blocked = changed.some((name) =>
    ['package.json', 'package-lock.json', 'deploy.mjs', 'launcher.mjs', 'probe.mjs', 'gateway.mjs'].includes(name),
  );
  return {
    changed,
    blocked,
    diff: showPatch({ changes }),
    revision: fingerprint(JSON.stringify(files)),
    current: installed.id,
  };
}

export function stageRelease(root, built, expected, verified) {
  const files = inventory(root);
  if (expected && expected !== fingerprint(JSON.stringify(files)))
    throw Error('Source changed. Review the update again.');
  const id = randomUUID();
  const path = join(data, 'releases', id);
  const work = copyProject({ root });
  try {
    if (expected && snapshotId(work.base) !== verified)
      throw Error('The source checked differs from the update. Review the checkout again.');
    for (const name of work.paths)
      if (files[name] !== fingerprint(fs.readFileSync(join(work.dir, name))))
        throw Error('Source changed during packaging.');
    if (Object.keys(files).some((name) => name !== 'package-lock.json' && !work.paths.includes(name)))
      throw Error('Source disappeared during packaging.');
    fs.mkdirSync(join(work.dir, 'dist'));
    if (!fs.lstatSync(built).isDirectory()) throw Error('Missing build directory.');
    for (const name of assets) {
      const src = join(built, name);
      const st = fs.lstatSync(src);
      if (!st.isFile() || st.nlink !== 1 || !st.size || st.size > 10000000)
        throw Error('Unexpected asset ' + name);
      fs.copyFileSync(src, join(work.dir, 'dist', name));
    }
    // Only an explicit private build may ship the local maintenance controls.
    const privateBuild = process.env.MEETUP_INTERNAL === '1' ||
      (!!expected && fs.existsSync(join(import.meta.dirname, 'dist', 'internal')));
    if (privateBuild !== fs.existsSync(join(built, 'internal')))
      throw Error('Build type changed. Rebuild before staging this release.');
    if (privateBuild) fs.writeFileSync(join(work.dir, 'dist', 'internal'), '1', { flag: 'wx' });
    // Rollback must retain the dependencies that were installed at staging.
    // Clone files where supported. Reject links outside the dependency tree.
    const modules=join(root,'node_modules');
    if(!fs.lstatSync(modules).isDirectory()) throw Error('Install dependencies in this checkout first.');
    fs.cpSync(modules,join(work.dir,'node_modules'),{
      recursive:true,verbatimSymlinks:true,mode:fs.constants.COPYFILE_FICLONE,
      filter(file) {
        const st=fs.lstatSync(file);
        if(st.isSymbolicLink()){
          if(fs.readlinkSync(file).startsWith('/') || !fs.realpathSync(file).startsWith(modules+'/'))
            throw Error('External dependency links require manual installation.');
        } else if(!st.isFile() && !st.isDirectory())throw Error('Unsupported dependency file.');
        return true;
      }
    });
    if(files['package-lock.json']){
      const lock=join(work.dir,'package-lock.json');
      if(!fs.existsSync(lock))fs.copyFileSync(join(root,'package-lock.json'),lock,fs.constants.COPYFILE_EXCL);
      if(fingerprint(fs.readFileSync(lock))!==files['package-lock.json'])throw Error('Dependency lock changed during packaging.');
    }
    fs.mkdirSync(join(data, 'releases'), { recursive: true });
    fs.renameSync(work.dir, path);
    return { id, root, files };
  } finally {
    work.clean();
  }
}

export function activateRelease(release) {
  const previous = fs.existsSync(manifest) ? JSON.parse(fs.readFileSync(manifest, 'utf8')) : null;
  if (previous) delete previous.previous;
  const tmp = manifest + '.' + randomUUID();
  fs.writeFileSync(tmp, JSON.stringify({ ...release, previous }), { mode: 0o600, flag: 'wx' });
  fs.renameSync(tmp, manifest);
}

export async function prepareUpdate(project, revision) {
  const preview = previewRelease(project.root);
  if (!preview.changed.length || revision !== preview.revision)
    throw Error('The checkout changed. Reopen the update preview.');
  if (preview.blocked) throw Error('Installer or dependency changes require a manual installation.');
  let candidate;
  const result = await runCheck(project, null, 'verify', undefined, false, (built, verified) => {
    candidate = stageRelease(project.root, built, revision, verified);
  }, undefined, fs.existsSync(join(import.meta.dirname, 'dist', 'internal')));
  return { result, candidate };
}
