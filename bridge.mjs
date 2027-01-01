// One paired workstation for the original profile. The M1 stores a public
// device fingerprint. The bearer credential never enters a browser or chat.
import fs from 'node:fs';
import { join } from 'node:path';
import { randomUUID, createHash, timingSafeEqual } from 'node:crypto';

export const isMac = (root) => typeof root === 'string' && root.startsWith('mac:');
export const fingerprint = (token) => createHash('sha256').update(token).digest('hex');
export const validShare = (name) => typeof name === 'string' && /^[a-z][a-z0-9_-]{0,47}$/.test(name);
const offline = 'Mac offline. Reconnect the companion and try again. Nothing was queued.';

// Reconstruct diagnostics from known fields only. Never forward raw probe errors or paths.
function readHealth(h) {
  if (!h || typeof h !== 'object') return;
  const unavailable = Array.isArray(h.unavailable) ? h.unavailable.slice(0, 50).filter(validShare) : [];
  const providers = {};
  for (const key of ['chatgpt', 'claude', 'gemini'])
    if (typeof h.providers?.[key] === 'boolean') providers[key] = h.providers[key];
  return {
    version: typeof h.version === 'string' && /^(dev|[0-9]{1,5}(\.[0-9]{1,5}){2})$/.test(h.version) ? h.version : undefined,
    revision: typeof h.revision === 'string' && /^[a-f0-9]{40}([a-f0-9]{24})?$/.test(h.revision) ? h.revision : undefined,
    dirty: typeof h.dirty === 'boolean' ? h.dirty : undefined,
    uptime: Number.isSafeInteger(h.uptime) && h.uptime >= 0 ? h.uptime : undefined,
    capacity: Number.isInteger(h.capacity) && h.capacity > 0 && h.capacity <= 16 ? h.capacity : undefined,
    cad: ['available', 'unavailable', 'disabled', 'checking'].includes(h.cad) ? h.cad : 'unknown',
    providers, unavailable,
    degraded: !!unavailable.length || h.cad === 'unavailable' || Object.values(providers).includes(false),
  };
}

export function loadBridge(home, changed) {
  const path = join(home, '.companion.json');
  const stat = fs.lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile() || stat.nlink !== 1 || stat.mode & 0o077 || stat.uid !== process.getuid())
    throw Error('Protect the companion pairing file.');
  const { digest } = JSON.parse(fs.readFileSync(path, 'utf8'));
  if (!/^[a-f0-9]{64}$/.test(digest)) throw Error('Invalid companion pairing.');
  return createBridge(digest, changed, () => fs.renameSync(path, path + '.revoked-' + randomUUID()));
}

export function createBridge(digest, changed = () => {}, revoke = () => {}) {
  const jobs = new Map();
  const history = [];
  function record(message) {
    history.unshift({ at: Date.now(), message });
    history.length = Math.min(history.length, 8);
  }
  let lastSeen, health, protocol, incompatible = false, maintenance = false;
  let last = 0,
    shares = [],
    tools = [],
    revoked = false,
    wait,
    expiry;
  const online = () => !revoked && last > Date.now() - 25000;
  function stop() {
    clearTimeout(expiry);
    if (last && !revoked) record('Disconnected');
    last = 0;
    maintenance = false;
    wait?.();
    for (const job of jobs.values())
      job.finish(
        Error(
          job.sent
            ? 'Mac disconnected. Check the working tree before retrying. No action was replayed.'
            : offline,
        ),
      );
    changed();
  }
  function touch() {
    const wasOnline = online();
    lastSeen = last = Date.now();
    if (!wasOnline) record('Connected');
    clearTimeout(expiry);
    expiry = setTimeout(stop, 25000).unref();
    if (!wasOnline) changed();
  }
  const info = () => ({
    online: online(), paired: !revoked, shares, tools, lastSeen, health, protocol, incompatible, maintenance,
    active: [...jobs.values()].filter(j => j.sent).length, history: history.slice(),
  });
  function call(project, op, args = {}, signal, progress) {
    signal?.throwIfAborted();
    if (!online()) throw Error(offline);
    if (maintenance) throw Error('Mac update in progress. Nothing was queued.');
    if (incompatible) throw Error('Incompatible Mac protocol.');
    if (!shares.some((s) => s.root === project.root)) throw Error('Folder is no longer shared by this Mac.');
    if (jobs.size >= 16) throw Error('Mac is busy. Try again shortly.');
    const id = randomUUID();
    const payload = { id, op, root: project.root, project: project.id, write: !!project.write, args };
    if (Buffer.byteLength(JSON.stringify(payload)) > 24000000) throw Error('Request too large for Mac.');
    return new Promise((resolve, reject) => {
      let heartbeat;
      function renew() {
        clearTimeout(heartbeat);
        heartbeat = setTimeout(
          () => finish(Error('Lost contact with the Mac task. Check the checkout before retrying.')),
          30000,
        ).unref();
      }
      const abort = () => finish(Error('Stopped'));
      const timer = setTimeout(
        () => finish(Error('Mac timed out. Check the checkout before retrying.')),
        op === 'verifyDraft' ? 1400000 : op === 'turn' ? 960000 : ['check','console','browserCheck'].includes(op) ? 420000 : (op==='apply' || op.startsWith('git')) ? 240000 : 60000,
      ).unref();
      function finish(error, value, answered=false) {
        const sent = jobs.get(id)?.sent;
        if (!jobs.delete(id)) return;
        if (sent && online()) changed();
        clearTimeout(timer);
        clearTimeout(heartbeat);
        signal?.removeEventListener('abort', abort);
        if(error && op==='apply' && sent && !answered) error.uncertain=true;
        if (error) reject(error);
        else resolve(value);
      }
      jobs.set(id, { payload, progress, finish, renew, sent: false });
      signal?.addEventListener('abort', abort, { once: true });
      wait?.();
    });
  }
  async function exchange(body, res) {
    if (revoked) throw Error('Pairing revoked.');
    if (body.kind === 'verify') return { maintenanceProtocol: 1 };
    if (body.kind === 'maintenance' && body.protocol === 1) {
      const entering = !maintenance;
      maintenance = true;
      wait?.();
      for (const job of jobs.values())
        if (!job.sent) job.finish(Error('Mac update in progress. Nothing was dispatched.'));
      if (entering) record('Maintenance started');
      touch();
      if (entering) changed();
      return { maintenanceProtocol: 1, idle: jobs.size === 0 };
    }
    if (body.kind === 'poll') {
      if (maintenance) {
        maintenance = false;
        record('Maintenance ended');
        changed();
      }
      if (body.protocol !== undefined && body.protocol !== 1) {
        if (!incompatible) record('Incompatible protocol');
        incompatible = true;
        protocol = Number.isSafeInteger(body.protocol) ? body.protocol : undefined;
        health = undefined;
        shares = [];
        tools = [];
        wait?.();
        for (const job of jobs.values())
          if (!job.sent) job.finish(Error('Incompatible Mac protocol.'));
        touch();
        changed();
        return { incompatible: true };
      }
      if (
        !Array.isArray(body.shares) ||
        body.shares.length > 50 ||
        !body.shares.every((s) => validShare(s.name) && typeof s.write === 'boolean')
      )
        throw Error('Invalid Mac folders.');
      const list = body.shares.map((s) => ({
        root: 'mac:' + s.name,
        write: s.write,
        freecad: s.freecad === true, trusted: s.write && s.trusted === true,
        milestones: s.trusted && ['commit','push-approved'].includes(s.milestones) ? s.milestones : undefined,
      }));
      const offered = body.scopedCad === true && Array.isArray(body.tools) ? body.tools : [];
      const nextHealth = body.protocol === 1 ? readHealth(body.health) : undefined;
      // Limit uptime-only owner updates to once per reported minute.
      const state = (s, t, p, h) => JSON.stringify([s, t, p, h && { ...h, uptime: Math.floor(h.uptime / 60) }]);
      const updated = incompatible || state(list, offered, body.protocol, nextHealth) !== state(shares, tools, protocol, health);
      if (incompatible) record('Compatible protocol restored');
      if (nextHealth) {
        if (nextHealth.cad !== health?.cad && nextHealth.cad === 'unavailable')
          record('FreeCAD discovery unavailable');
        if (health?.cad === 'unavailable' && nextHealth.cad === 'available')
          record('FreeCAD discovery restored');
        if (nextHealth.unavailable.length !== (health?.unavailable.length ?? 0))
          record(nextHealth.unavailable.length ? 'Folders unavailable: ' + nextHealth.unavailable.length : 'Folders restored');
        for (const [name, found] of Object.entries(nextHealth.providers)) {
          const previous = health?.providers[name];
          if (!found && previous !== false) record(name + ' CLI missing');
          if (found && previous === false) record(name + ' CLI restored');
        }
      }
      incompatible = false;
      protocol = body.protocol;
      health = nextHealth;
      for (const job of jobs.values())
        if (!job.sent && !list.some(s => s.root === job.payload.root))
          job.finish(Error('Mac folder unavailable.'));

      shares = list;
      tools = offered;
      touch();
      if (updated) changed();
      if (![...jobs.values()].some((j) => !j.sent))
        await new Promise((resolve) => {
          wait?.();
          const timer = setTimeout(done, 12000);
          function done() {
            clearTimeout(timer);
            res.off('close', done);
            if (wait === done) wait = undefined;
            resolve();
          }
          wait = done;
          res.once('close', done);
        });
      if (!res.destroyed && online() && !incompatible && !maintenance) {
        const next = [...jobs.values()].find((j) => !j.sent);
        if (next) {
          next.sent = true;
          next.renew();
          changed();
          return next.payload;
        }
      }
      return {};
    }
    const job = jobs.get(body.id);
    if (!job?.sent) return { cancel: true };
    touch();
    job.renew();
    if (body.kind === 'progress') job.progress?.(body.text, body.activity);
    else if (body.kind === 'result') job.finish(body.error ? Error(String(body.error)) : null, body.value,!body.uncertain);
    else throw Error('Invalid message.');
    return {};
  }
  return {
    info,
    call,
    stop,
    exchange,
    accepts(token) {
      return (
        !revoked &&
        typeof token === 'string' &&
        /^[a-f0-9]{64}$/.test(token) &&
        timingSafeEqual(Buffer.from(fingerprint(token)), Buffer.from(digest))
      );
    },
    revoke() {
      revoke();
      revoked = true;
      history.length = 0;
      health = protocol = lastSeen = undefined;
      incompatible = false;
      shares = [];
      tools = [];
      stop();
    },
  };
}
