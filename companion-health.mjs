import fs from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';

function executable(command) {
  const paths = command.includes('/')
    ? [command]
    : (process.env.PATH || '').split(delimiter).filter(Boolean).map(dir => join(dir, command));
  return paths.some(path => {
    try {
      fs.accessSync(path, fs.constants.X_OK);
      return fs.statSync(path).isFile();
    } catch {
      return false;
    }
  });
}

// Only aliases cross the bridge. Keep the same canonical path check at execution time.
export function inventory(config, folder, validShare) {
  if (!config.shares || typeof config.shares !== 'object' || Array.isArray(config.shares))
    throw Error('Invalid Mac folder configuration.');
  const entries = Object.entries(config.shares);
  if (entries.length > 50) throw Error('Too many Mac folders.');
  const shares = [], unavailable = [];
  for (const [name, share] of entries) {
    if (!validShare(name)) throw Error('Invalid Mac folder alias.');
    if (typeof share?.path !== 'string' || !isAbsolute(share.path))
      throw Error('Invalid Mac folder configuration.');
    try {
      if (folder(share.path) === share.path) {
        fs.accessSync(share.path, fs.constants.R_OK | fs.constants.X_OK);
        shares.push({ name, ...(share.trusted === true && share.write === true ? {trusted:true,...(share.gitPublish?.milestones?{milestones:share.gitPublish.milestones}:{})}:{}), write: share.write === true, freecad: share.freecad === true });
        continue;
      }
    } catch {
      // A removable volume or a moved folder can become available again.
    }
    unavailable.push(name);
  }
  return { shares, unavailable };
}

export const taskCapacity = 2;

export function monitor(config, inspect, bins, discover, now = () => performance.now()) {
  let next = 0, pending, tools = [];
  let cad = config.freecad ? 'checking' : 'disabled';
  let folders, providers;
  function refresh() {
    if (now() < next) return pending;
    next = now() + 60000;
    folders = inspect();
    providers = Object.fromEntries(Object.entries(bins).map(([key, cmd]) => [key, executable(cmd)]));
    if (!config.freecad || pending) return pending;
    pending = Promise.resolve().then(() => discover(config)).catch(() => []).then(result => {
      tools = result;
      cad = tools.length ? 'available' : 'unavailable';
    }).finally(() => { pending = undefined; });
    return pending;
  }
  return {
    refresh,
    poll() {
      refresh();
      const build = typeof MEETUP_BUILD === 'undefined' ? { version: 'dev' } : MEETUP_BUILD;
      return {
        kind: 'poll', protocol: 1, scopedCad: true, shares: folders.shares, tools,
        health: {
          ...build, uptime: Math.floor(process.uptime()), capacity: taskCapacity,
          unavailable: folders.unavailable, providers, cad,
        },
      };
    },
  };
}

// Stop before the bridge expires the job at 30 seconds. A transient failure
// can be retried, but a cancelled or unauthorized job must stop immediately.
function transient(error) {
  const status = error?.status;
  return status == null || status === 408 || status === 429 || status >= 500;
}

export function jobHeartbeat(controller, exchange, id) {
  let waiting = false, stopped = false, deadline;
  let pending = {};
  function renew(elapsed = 0) {
    clearTimeout(deadline);
    deadline = setTimeout(() => controller.abort(), Math.max(0, 24000 - elapsed));
  }
  renew();
  const timer = setInterval(async () => {
    if (waiting || stopped || controller.signal.aborted) return;
    waiting = true;
    const sent = performance.now();
    const update = pending;
    pending = {};
    try {
      const response = await exchange({ kind: 'progress', id, ...update });
      if (stopped || controller.signal.aborted) return;
      if (response.cancel) controller.abort();
      else renew(performance.now() - sent);
    } catch (error) {
      if (stopped) return;
      if (!transient(error)) controller.abort();
      else pending = { ...update, ...pending };
    } finally {
      waiting = false;
    }
  }, 1500);
  return {
    report(value, line) {
      if (value !== undefined) pending.text = value.slice(0, 200000);
      if (line) pending.activity = line.slice(0, 500);
    },
    stop() {
      stopped = true;
      clearInterval(timer);
      clearTimeout(deadline);
    },
  };
}

// Re-deliver only the result, never the operation. A duplicate result for a
// completed job is acknowledged with cancel by the bridge.
export async function deliverResult(exchange, reply, delay) {
  const waits = [0, 500, 1500];
  for (const [attempt, wait] of waits.entries()) {
    if (wait) await delay(wait);
    try {
      return await exchange(reply);
    } catch (error) {
      if (attempt === waits.length - 1 || !transient(error)) throw error;
    }
  }
}
