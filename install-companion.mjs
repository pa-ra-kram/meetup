// Local-only installation. Sharing folders and updating the executable require
// a trusted terminal on the Mac. The server receives just the pairing digest.
import fs from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { activate, artifact, awaitIdle, awaitStopped, exclusiveInstall, shutdownPid } from './companion-update.mjs';
import { build } from 'esbuild';
import { githubRepo } from './companion-git.mjs';
import { fingerprint, validShare } from './bridge.mjs';

process.umask(0o077);
const base = join(homedir(), 'Library/Application Support/Meetup Companion');
const file = join(base, 'pairing.json');
const [action, ...args] = process.argv.slice(2);
fs.mkdirSync(base, { recursive: true, mode: 0o700 });
if (fs.realpathSync(base) !== base || fs.statSync(base).mode & 0o077)
  throw Error('Protect the companion directory.');
function save(config) {
  const tmp = file + '.' + randomUUID();
  fs.writeFileSync(tmp, JSON.stringify(config, null, 2), { mode: 0o600, flag: 'wx' });
  fs.renameSync(tmp, file);
}
if (action === 'init') {
  if (fs.existsSync(file))
    throw Error('Already paired. Preserve pairing.json or move it aside before pairing again.');
  const origin = new URL(args[0]);
  if (origin.origin !== args[0] || origin.protocol !== 'https:')
    throw Error('Enter an HTTPS origin without a trailing slash.');
  const token = randomBytes(32).toString('hex');
  save({ origin: origin.origin, token, shares: {} });
  fs.writeFileSync(join(base, 'server.json'), JSON.stringify({ digest: fingerprint(token) }), {
    mode: 0o600,
  });
  console.log(
    'Install server.json as .companion.json in the server data directory. Keep pairing.json private.',
  );
} else if (action === 'share') {
  const [name, path, access = 'read', freecad] = args;
  if (!validShare(name) || !['read', 'review'].includes(access))
    throw Error('Expected a folder alias, path and read or review.');
  const config = JSON.parse(fs.readFileSync(file));
  const root = fs.realpathSync(path);
  const { folder } = await import('./tools.mjs');
  if (folder(root) !== root || base === root || base.startsWith(root + '/') || root.startsWith(base + '/'))
    throw Error('Choose a specific project outside the service folder.');
  for (const [alias, s] of Object.entries(config.shares)) {
    if (name === alias && s.path !== root) throw Error('Use a new alias when changing folders.');
    if (name !== alias && (s.path === root || s.path.startsWith(root + '/') || root.startsWith(s.path + '/')))
      throw Error('Overlapping shares are not supported.');
  }
  if (freecad) {
    const command = fs.realpathSync(freecad);
    fs.accessSync(command, fs.constants.X_OK);
    if (config.freecad && config.freecad !== command)
      throw Error('A different FreeCAD integration is already configured.');
    config.freecad = command;
  }
  config.shares[name] = { path: root, write: access === 'review', freecad: !!freecad };
  save(config);
  console.log('Shared folder settings saved. Run install to apply.');
} else if (action === 'milestones') {
  const [alias,mode]=args;
  const config=JSON.parse(fs.readFileSync(file));
  const share=Object.hasOwn(config.shares,alias) && config.shares[alias];
  if(!share?.trusted || !share.gitPublish || !['commit','off','push-approved'].includes(mode) ||
     share.gitPublish.branch==='meetup-local') throw Error('Pin publication on a trusted share first. Use milestones <share> off|commit|push-approved.');
  share.gitPublish.milestones=mode==='off'?undefined:mode;
  save(config);
  console.log('Milestone policy saved. Run install, then opt in in the project.');
} else if (action === 'trust') {
  const [alias, permission] = args;
  const config = JSON.parse(fs.readFileSync(file));
  const share = Object.hasOwn(config.shares,alias) && config.shares[alias];
  if (!share?.write || !['on','off'].includes(permission)) throw Error('Use trust <reviewed share> on|off');
  share.trusted = permission === 'on';
  if (!share.trusted && share.gitPublish) delete share.gitPublish.milestones;
  save(config);
  console.log('Trusted development capability saved. Run install, then select Trusted in project settings.');
} else if (action === 'cad-identity') {
  const [alias, permission] = args;
  const config = JSON.parse(fs.readFileSync(file));
  const share = Object.hasOwn(config.shares,alias) && config.shares[alias];
  if (!share?.freecad || !['on','off'].includes(permission)) throw Error('Use cad-identity <FreeCAD share> on|off');
  share.identityRead = permission === 'on';
  save(config);
  console.log('Fixed FreeCAD identity and bounds inspection saved. Run install to apply.');
} else if (action === 'git-publish') {
  const [alias, repo, branch] = args;
  const config = JSON.parse(fs.readFileSync(file));
  const share = Object.hasOwn(config.shares, alias) && config.shares[alias];
  if (!share || share.write !== true) throw Error('Choose a reviewed share.');
  if (repo === 'off' && args.length === 2) delete share.gitPublish;
  else {
    if (args.length !== 3 || !githubRepo(repo) || share.gitSync !== repo ||
        !/^[a-zA-Z0-9_][a-zA-Z0-9_./-]*$/.test(branch) || ['HEAD','meetup-local'].includes(branch))
      throw Error('Use git-publish <review share> <matching git-sync owner/repo> <branch> or git-publish <share> off.');
    share.gitPublish = { repository: repo, branch };
  }
  save(config);
  console.log('Git publication settings saved. Run install to apply.');
} else if (action === 'git-sync') {
  const [alias, repo] = args;
  const config = JSON.parse(fs.readFileSync(file));
  if (args.length !== 2 || !Object.hasOwn(config.shares, alias) ||
      config.shares[alias].write !== true || !(repo === 'off' || githubRepo(repo)))
    throw Error('Use git-sync <review share> <GitHub owner/repo or off>.');
  if (config.shares[alias].gitSync !== repo) delete config.shares[alias].gitPublish;
  if (repo === 'off') delete config.shares[alias].gitSync;
  else config.shares[alias].gitSync = repo;
  save(config);
  console.log('Git sync settings saved. Run install to apply.');
} else if (action === 'unshare') {
  const config = JSON.parse(fs.readFileSync(file));
  if (!Object.hasOwn(config.shares, args[0])) throw Error('Unknown share.');
  delete config.shares[args[0]];
  save(config);
  console.log('Folder removed. Run install to apply.');
} else if (action === 'install') {
  await exclusiveInstall(base, install);
} else
  throw Error(
    'Use init <https-origin>, share <alias> <path> [read|review] [FreeCAD MCP executable], git-sync <alias> <owner/repo|off>, git-publish <alias> <owner/repo> <branch>, milestones <alias> off|commit|push-approved, unshare <alias>, or install.',
  );

async function install(drain) {
  if (!fs.existsSync(file)) throw Error('Initialize this Mac first.');
  const pairingHash = artifact(file);
  const executable = join(base, 'companion.mjs');
  const tmp = executable + '.' + randomUUID();
  // Capture source identity once at build time. Source archives may have no Git metadata.
  const source = import.meta.dirname;
  const metadata = { version: JSON.parse(fs.readFileSync(join(source, 'package.json'), 'utf8')).version };
  if (fs.existsSync(join(source, '.git'))) {
    const git = (...args) => spawnSync('git', ['--no-optional-locks', ...args], { cwd: source, encoding: 'utf8' });
    const head = git('rev-parse', '--verify', 'HEAD');
    const status = git('status', '--porcelain', '--untracked-files=normal');
    if (head.status === 0) metadata.revision = head.stdout.trim();
    if (status.status === 0) metadata.dirty = !!status.stdout;
  }
  await build({
    define: { MEETUP_BUILD: JSON.stringify(metadata) },
    entryPoints: [join(import.meta.dirname, 'companion.mjs')],
    platform: 'node',
    format: 'esm',
    bundle: true,
    target: 'node24',
    outfile: tmp,
    banner: {
      js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
    },
  });
  const probe = join(base, 'verify.mjs');
  fs.renameSync(tmp, probe);
  const env = {
    HOME: homedir(),
    MEETUP_HOME: base,
    PATH: [
      dirname(process.execPath),
      '/opt/homebrew/bin',
      '/usr/local/bin',
      '/usr/bin',
      '/bin',
      '/usr/sbin',
      '/sbin',
    ].join(':'),
    LANG: 'en_US.UTF-8',
  };
  for (const [name, cmd] of Object.entries({ CODEX: 'codex', CLAUDE: 'claude', AGY: 'agy' })) {
    const found = spawnSync('/usr/bin/which', [cmd], { encoding: 'utf8' }).stdout.trim();
    const bundled = join(homedir(), 'Library/Application Support/Meetup/bin', cmd);
    if (found.startsWith('/')) env['MEETUP_' + name] = found;
    else if (fs.existsSync(bundled)) env['MEETUP_' + name] = bundled;
  }
  execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      "import {verifyInstall} from './verify.mjs'; await verifyInstall()",
    ],
    { cwd: base, env, timeout: 30000, stdio: 'ignore' },
  );
  const label = 'local.meetup.companion',
    domain = 'gui/' + process.getuid();
  const plist = join(homedir(), 'Library/LaunchAgents', label + '.plist');
  const config = {
    Label: label,
    ProgramArguments: [process.execPath, executable],
    WorkingDirectory: base,
    EnvironmentVariables: env,
    KeepAlive: true,
    RunAtLoad: true,
    ThrottleInterval: 10,
    Umask: 63,
    StandardErrorPath: join(base, 'error.log'),
  };
  fs.mkdirSync(dirname(plist), { recursive: true });
  execFileSync('/usr/bin/plutil', ['-convert', 'xml1', '-o', plist + '.new', '-'], {
    input: JSON.stringify(config),
  });
  execFileSync('/usr/bin/plutil', ['-lint', plist + '.new']);
  const service = domain + '/' + label;
  const candidate = artifact(probe);
  const prior = fs.existsSync(executable) ? artifact(executable) : undefined;
  const launch = (...args) => spawnSync('/bin/launchctl', args, { encoding: 'utf8', timeout: 15000 });
  function inspect() {
    const result = launch('print', service);
    if (result.status === 0) return result.stdout;
    if (result.status === 113) return null;
    throw Error('Cannot determine LaunchAgent state.');
  }
  const pid = () => Number(inspect()?.match(/^\s*pid = (\d+)$/m)?.[1]);
  const agent = {
    loaded: () => inspect() !== null,
    async stop(expected) {
      const priorPid = shutdownPid(pid(), expected);
      if (launch('bootout', service).status !== 0) throw Error('Could not stop the LaunchAgent.');
      await awaitStopped(agent.loaded, () => {
        try {
          process.kill(priorPid, 0); // Existence check only.
          return true;
        } catch (error) {
          if (error.code === 'ESRCH') return false;
          throw error;
        }
      });
    },
    async start() {
      for (let i = 0; i < 10; i++) {
        const result = launch('bootstrap', domain, plist);
        if (result.status === 0) return;
        if (result.status !== 5) break;
        await new Promise(resolve => setTimeout(resolve, 500));
      }
      throw Error('Could not start the LaunchAgent.');
    },
  };
  const nonce = drain();
  await activate([[executable, probe], [plist, plist + '.new']], agent, async updating => {
    const idlePid = await awaitIdle(base, nonce, pid, updating ? candidate : prior);
    if (artifact(file) !== pairingHash) throw Error('Pairing configuration changed during installation.');
    return idlePid;
  });
  console.log('Companion connected in maintenance mode. SHA-256 ' + candidate);
}
