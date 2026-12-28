import { timingSafeEqual } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// The reverse proxy must enforce LAN-only access, authenticate the user,
// strip client-supplied identity/key headers and set both headers itself.
// Keep this configuration outside the project and release directories.
export function loadAccess(home) {
  const path = join(home, '.lan.json');
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) {
    if (process.env.MEETUP_SERVER === '1') throw Error('Server access configuration is missing.');
    return null;
  }
  if (!stat.isFile() || stat.uid !== process.getuid() || (stat.mode & 0o077) || stat.nlink !== 1)
    throw Error('.lan.json must be a private file owned by the service user.');
  let config;
  try { config = JSON.parse(readFileSync(path, 'utf8')); }
  catch { throw Error('Cannot read .lan.json.'); }
  return proxyAccess(config);
}

export function proxyAccess(config) {
  const { origin, owner, key } = config || {};
  if (typeof origin !== 'string' || !/^https:\/\/[a-z0-9.-]+(:[0-9]+)?$/.test(origin) ||
      new URL(origin).origin !== origin || typeof owner !== 'string' || !/^[\w@.+-]{1,200}$/.test(owner) ||
      typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key))
    throw Error('Expected an HTTPS origin, owner and 32-byte lowercase hex proxy key in .lan.json.');
  const expected = Buffer.from(key);
  return {
    origin,
    allows(headers) {
      const supplied = Buffer.from(headers['x-meetup-key'] || '');
      return headers.host === new URL(origin).host && headers['x-forwarded-proto'] === 'https' &&
        headers['x-meetup-user'] === owner && supplied.length === expected.length &&
        timingSafeEqual(supplied, expected);
    },
  };
}

export const validProfile = id => typeof id === 'string' &&
  (id === 'default' || /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id));

export function allowRequest(access, local, method, url, headers) {
  const origin = access?.origin || local;
  if (url.origin !== origin || url.username || url.password) return false;
  if (headers.host === new URL(local).host) {
    if (headers.forwarded || Object.keys(headers).some(k => k.startsWith('x-forwarded-') ||
        k === 'x-meetup-user' || k === 'x-meetup-key')) return false;
    // Preserve the launcher's asset probes and the installer's release probe.
    if (access) return !headers.origin && (
      (method === 'GET' && ['/', '/app.js', '/app.css', '/icon.svg'].includes(url.pathname)) ||
      (method === 'POST' && url.pathname === '/api/version'));
  } else if (!access?.allows(headers)) return false;
  if (access) {
    const id = headers['x-meetup-profile'];
    if (!validProfile(id) || (method === 'POST' && headers.origin !== origin)) return false;
    if (['/api/create-profile', '/api/profiles'].includes(url.pathname) &&
        (id !== 'default' || headers['x-meetup-directory'] !== '1')) return false;
    if (url.pathname === '/events' && url.searchParams.get('profile') !== id) return false;
  }
  return (method === 'GET' && url.pathname === '/oauth') ||
    (headers.origin === undefined || headers.origin === origin);
}
