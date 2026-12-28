// Local-only installation. Sharing folders and updating the executable require
// a trusted terminal on the Mac. The server receives just the pairing digest.
import fs from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { build } from 'esbuild';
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
} else if (action === 'unshare') {
  const config = JSON.parse(fs.readFileSync(file));
  if (!Object.hasOwn(config.shares, args[0])) throw Error('Unknown share.');
  delete config.shares[args[0]];
  save(config);
  console.log('Folder removed. Run install to apply.');
} else if (action === 'install') {
  if (!fs.existsSync(file)) throw Error('Initialize this Mac first.');
  const executable = join(base, 'companion.mjs');
  const tmp = executable + '.' + randomUUID();
  await build({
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
      "import {sharesFor} from './verify.mjs';import fs from 'node:fs';sharesFor(JSON.parse(fs.readFileSync('pairing.json')))",
    ],
    { cwd: base, env },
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
  if (fs.existsSync(executable)) fs.copyFileSync(executable, executable + '.previous');
  fs.renameSync(probe, executable);
  fs.renameSync(plist + '.new', plist);
  if (spawnSync('launchctl', ['print', service]).status === 0)
    execFileSync('launchctl', ['bootout', service]);
  for (let i = 0; i < 10; i++) {
    const r = spawnSync('launchctl', ['bootstrap', domain, plist]);
    if (!r.status) break;
    if (i === 9 || r.status !== 5) throw Error('Check the companion LaunchAgent.');
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  console.log('Companion installed. Verify Online in Meetup Connections.');
} else
  throw Error(
    'Use init <https-origin>, share <alias> <path> [read|review] [FreeCAD MCP executable], unshare <alias>, or install.',
  );
