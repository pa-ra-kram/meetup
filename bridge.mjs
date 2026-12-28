// One paired workstation for the original profile. The M1 stores a public
// device fingerprint. The bearer credential never enters a browser or chat.
import fs from 'node:fs';
import { join } from 'node:path';
import { randomUUID, createHash, timingSafeEqual } from 'node:crypto';

export const isMac = (root) => typeof root === 'string' && root.startsWith('mac:');
export const fingerprint = (token) => createHash('sha256').update(token).digest('hex');
export const validShare = (name) => typeof name === 'string' && /^[a-z][a-z0-9_-]{0,47}$/.test(name);
const offline = 'Mac offline. Reconnect the companion and try again. Nothing was queued.';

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
  let last = 0,
    shares = [],
    tools = [],
    revoked = false,
    wait,
    expiry;
  const online = () => !revoked && last > Date.now() - 25000;
  function stop() {
    clearTimeout(expiry);
    last = 0;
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
    last = Date.now();
    clearTimeout(expiry);
    expiry = setTimeout(stop, 25000).unref();
    if (!wasOnline) changed();
  }
  const info = () => ({ online: online(), paired: !revoked, shares, tools });
  function call(project, op, args = {}, signal, progress) {
    signal?.throwIfAborted();
    if (!online()) throw Error(offline);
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
        op === 'turn' ? 960000 : op === 'check' ? 420000 : 60000,
      ).unref();
      function finish(error, value) {
        if (!jobs.delete(id)) return;
        clearTimeout(timer);
        clearTimeout(heartbeat);
        signal?.removeEventListener('abort', abort);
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
    if (body.kind === 'poll') {
      if (
        !Array.isArray(body.shares) ||
        body.shares.length > 50 ||
        !body.shares.every((s) => validShare(s.name) && typeof s.write === 'boolean')
      )
        throw Error('Invalid Mac folders.');
      const list = body.shares.map((s) => ({
        root: 'mac:' + s.name,
        write: s.write,
        freecad: s.freecad === true,
      }));
      const offered = Array.isArray(body.tools) ? body.tools : [];
      const updated = JSON.stringify([list, offered]) !== JSON.stringify([shares, tools]);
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
      if (!res.destroyed && online()) {
        const next = [...jobs.values()].find((j) => !j.sent);
        if (next) {
          next.sent = true;
          next.renew();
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
    else if (body.kind === 'result') job.finish(body.error ? Error(String(body.error)) : null, body.value);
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
      shares = [];
      tools = [];
      stop();
    },
  };
}
