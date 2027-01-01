import { serverSettings } from './service-settings.mjs';
import { stageRelease, activateRelease } from './releases.mjs';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, chmodSync, readFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
if (process.env.MEETUP_HOME) throw Error('Use the default data directory to install the login service.');
process.umask(0o077);
const home = homedir();
const label = 'local.meetup.chat';
const plist = join(home, 'Library/LaunchAgents', label + '.plist');
const domain = 'gui/' + process.getuid();
const data = join(home, 'Library/Application Support/Meetup');
const which = (s) => spawnSync('/usr/bin/which', [s], { encoding: 'utf8' }).stdout?.trim() || s;
const escape = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
mkdirSync(dirname(plist), { recursive: true });
mkdirSync(data, { recursive: true, mode: 0o700 });
mkdirSync(join(data, 'work'), { recursive: true });
const lan = existsSync(join(data, '.lan.json'));
if (!lan && (process.env.MEETUP_SERVER === '1' || (existsSync(plist) && readFileSync(plist,'utf8').includes('MEETUP_SERVER'))))
  throw Error('Restore server access settings before deploying.');
const serviceConfig = lan ? serverSettings(plist) : {};
const release = stageRelease(import.meta.dirname, join(import.meta.dirname, 'dist'));
writeFileSync(join(data, 'launcher.mjs'), readFileSync(join(import.meta.dirname, 'launcher.mjs')), {
  mode: 0o600,
});
if (lan) {
  writeFileSync(join(data,'probe.mjs'), readFileSync(join(import.meta.dirname,'probe.mjs')), {mode:0o600});
}
const vars = {
  ...(lan ? {MEETUP_SERVER:'1', MEETUP_PROJECTS:dirname(import.meta.dirname),
    ...serviceConfig} : {}),
  PATH: [
    dirname(process.execPath),
    '/opt/homebrew/bin',
    join(home, '.local/bin'),
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
    '/usr/sbin',
    '/sbin',
  ].join(':'),
  MEETUP_AGY:
    process.env.MEETUP_AGY || (existsSync(join(data, 'bin/agy')) ? join(data, 'bin/agy') : which('agy')),
  MEETUP_CLAUDE: process.env.MEETUP_CLAUDE || which('claude'),
  MEETUP_CODEX: process.env.MEETUP_CODEX || which('codex'),
  HOME: home,
};
const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array><string>${escape(process.execPath)}</string><string>${escape(join(data, 'launcher.mjs'))}</string></array>
<key>WorkingDirectory</key><string>${escape(import.meta.dirname)}</string>
<key>EnvironmentVariables</key><dict>${Object.entries(vars)
  .map(([k, v]) => '<key>' + k + '</key><string>' + escape(v) + '</string>')
  .join('')}</dict>
<key>KeepAlive</key><true/><key>RunAtLoad</key><true/>
<key>StandardErrorPath</key><string>${escape(data)}/server.log</string>
</dict></plist>`;
const unchanged = existsSync(plist) && readFileSync(plist, 'utf8') === xml;
writeFileSync(plist, xml, { mode: 0o600 });
chmodSync(plist, 0o600);
execFileSync('plutil', ['-lint', plist]);
const service = domain + '/' + label;
const loaded = spawnSync('launchctl', ['print', service]).status === 0;
activateRelease(release);
if (loaded && unchanged) {
  execFileSync('launchctl', ['kickstart', '-k', service]);
} else {
  if (loaded) execFileSync('launchctl', ['bootout', service]);
  for (let i = 0; i < 12; i++) {
    const result = spawnSync('launchctl', ['bootstrap', domain, plist], { encoding: 'utf8' });
    if (!result.status) break;
    if (i === 11 || result.status !== 5) throw Error(result.stderr);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}
for (let i = 0; i < 30; i++) {
  await new Promise((resolve) => setTimeout(resolve, 300));
  const r = await fetch('http://127.0.0.1:4317/').catch(() => null);
  if (r?.ok && (await r.text()).includes('<title>Meetup</title>')) {
    const live = await fetch('http://127.0.0.1:4317/api/version', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-meetup': '1' },
      body: '{}',
    })
      .then((r) => r.json())
      .catch(() => null);
    if (live?.release !== release.id) continue;
    console.log('Meetup available at http://127.0.0.1:4317');
    process.exit(0);
  }
}
throw Error('Check ' + data + '/server.log');
