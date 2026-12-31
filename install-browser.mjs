import { execFileSync } from 'node:child_process';
import { mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

process.umask(0o077);
const cwd = join(homedir(), 'Library/Application Support/Meetup Browser/1.66.1');
mkdirSync(cwd, { recursive: true });
execFileSync(
  'npm',
  ['install', '--no-audit', '--no-fund', '--ignore-scripts', '--save-exact', 'playwright-core@1.66.1'],
  { cwd, stdio: 'inherit' },
);
if (!existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'))
  execFileSync(
    process.execPath,
    ['node_modules/playwright-core/cli.js', 'install', 'chromium', '--only-shell'],
    {
      cwd,
      stdio: 'inherit',
      env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: join(cwd, 'browsers') },
    },
  );
