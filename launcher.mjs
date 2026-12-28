// Installed separately so editing the checkout cannot alter the running app.
import fs from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { once } from 'node:events';
process.umask(0o077);
const home = import.meta.dirname;
const manifest = join(home, 'release.json');
const info = JSON.parse(fs.readFileSync(manifest, 'utf8'));
process.env.MEETUP_HOME = home;
process.env.MEETUP_INSTALL_ROOT = info.root;
process.env.MEETUP_RELEASE = info.id;
const port = Number(process.env.MEETUP_PORT || 4317);
try {
  const { start } = await import(pathToFileURL(join(home, 'releases', info.id, 'server.mjs')));
  const server = start(port);
  process.on('SIGTERM', () => server.stop());
  process.on('SIGINT', () => server.stop());
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + port;
  for (const path of ['/', '/app.js', '/app.css']) {
    const response = await fetch(base + path, { signal: AbortSignal.timeout(5000) });
    if (!response.ok || !(await response.text()).length) throw Error('Startup check failed');
  }
  if (process.env.MEETUP_SERVER === '1') {
    const { probeState } = await import('./probe.mjs');
    await probeState(home, port);
  }
  server.ready = true;
} catch (error) {
  console.error('Meetup startup failed', error.message);
  if (info.previous && JSON.parse(fs.readFileSync(manifest, 'utf8')).id === info.id) {
    fs.writeFileSync(manifest + '.restore', JSON.stringify(info.previous));
    fs.renameSync(manifest + '.restore', manifest);
  }
  process.exit(1);
}
