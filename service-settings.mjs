import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

// A shell invoking the installer normally has neither of the service's
// settings. Only inherit these two values, and honor an explicit empty list.
export function serverSettings(plist, env = process.env) {
  const saved = existsSync(plist)
    ? JSON.parse(execFileSync('/usr/bin/plutil', ['-extract', 'EnvironmentVariables', 'json', '-o', '-', plist],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }))
    : {};
  const concurrency = env.MEETUP_CONCURRENCY ?? saved.MEETUP_CONCURRENCY ?? '2';
  const urls = env.MEETUP_MCP_URLS ?? saved.MEETUP_MCP_URLS ?? '';
  if (typeof concurrency !== 'string' || !/^[1-8]$/.test(concurrency) || typeof urls !== 'string')
    throw Error('Check the existing server concurrency and MCP settings before installation.');
  return { MEETUP_CONCURRENCY: concurrency, MEETUP_MCP_URLS: urls };
}
