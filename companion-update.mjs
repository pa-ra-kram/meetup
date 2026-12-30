import fs from 'node:fs';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

export const artifact = path => createHash('sha256').update(fs.readFileSync(path)).digest('hex');

function optional(path) {
  try {
    return fs.readFileSync(path, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

// Hold the installer lock through rollback. An empty lock only serializes staging.
class RecoveryRequired extends AggregateError {}

export async function exclusiveInstall(base, install) {
  const lock = join(base, 'install.lock');
  const fd = fs.openSync(lock, 'wx', 0o600);
  let release = true;
  try {
    await install(() => {
      const nonce = randomUUID();
      fs.writeFileSync(fd, nonce);
      return nonce;
    });
  } catch (error) {
    if (error instanceof RecoveryRequired) release = false;
    throw error;
  } finally {
    fs.closeSync(fd);
    if (release) fs.unlinkSync(lock);
  }
}

// Only the local installer can request a drain. Keep processing existing results.
export async function pauseForInstall(base, hash, running, exchange) {
  const lock = join(base, 'install.lock');
  const nonce = optional(lock);
  if (!nonce) return false;
  const response = await exchange({ kind: 'maintenance', protocol: 1 });
  if (!running.size && response.maintenanceProtocol === 1 && response.idle === true && optional(lock) === nonce) {
    const ack = join(base, 'install-ack.json');
    const tmp = ack + '.' + randomUUID();
    fs.writeFileSync(tmp, JSON.stringify({ nonce, hash, pid: process.pid, at: Date.now() }), { flag: 'wx', mode: 0o600 });
    fs.renameSync(tmp, ack);
  }
  return true;
}

export async function awaitIdle(base, nonce, pid, hash, timeout = 60000) {
  const end = performance.now() + timeout;
  do {
    const ack = JSON.parse(optional(join(base, 'install-ack.json')) || 'null');
    const age = Date.now() - ack?.at;
    if (ack?.nonce === nonce && ack.hash === hash && Number.isSafeInteger(ack.at) && age >= 0 && age < 5000 &&
        Number.isSafeInteger(ack.pid) && ack.pid > 0 && ack.pid === pid()) return ack.pid;
    if (performance.now() >= end) break;
    await delay(500);
  } while (true);
  throw Error('No verified idle acknowledgement. Check for active work, a legacy agent or server connectivity.');
}

export function shutdownPid(pid, expected) {
  if (!Number.isSafeInteger(pid) || pid <= 0 || pid > 0x7fffffff ||
      (expected !== undefined && pid !== expected))
    throw Error('LaunchAgent PID missing, invalid or changed before shutdown.');
  return pid;
}

// bootout can return before the process has exited. Require both observations.
export async function awaitStopped(loaded, alive, timeout = 15000) {
  const end = performance.now() + timeout;
  do {
    if (!loaded() && !alive()) return;
    if (performance.now() >= end) break;
    await delay(200);
  } while (true);
  throw Error('LaunchAgent shutdown could not be confirmed.');
}

// The caller holds the lock. Never restore files underneath a possibly running candidate.
export async function activate(files, service, verify) {
  const loaded = service.loaded();
  const previous = files.map(([target]) => fs.existsSync(target));
  if (loaded && !previous.every(Boolean)) throw Error('Incomplete running installation.');
  const idlePid = loaded ? await verify(false) : undefined;
  for (const [index, [target]] of files.entries()) {
    if (!previous[index]) continue;
    const backup = target + '.previous';
    const tmp = backup + '.' + randomUUID();
    fs.copyFileSync(target, tmp, fs.constants.COPYFILE_EXCL);
    fs.renameSync(tmp, backup);
  }
  if (loaded) {
    try {
      await service.stop(idlePid);
    } catch (error) {
      throw new RecoveryRequired([error], 'Shutdown unverified. Original files unchanged. Maintenance lock retained.');
    }
  }
  let replaced = 0;
  try {
    for (const [target, staged] of files) {
      fs.renameSync(staged, target);
      replaced++;
    }
    await service.start();
    await verify(true);
  } catch (cause) {
    try {
      if (service.loaded()) await service.stop();
      for (let i = 0; i < replaced; i++) {
        const [target] = files[i];
        if (!previous[i]) fs.renameSync(target, target + '.failed.' + randomUUID());
        else {
          const tmp = target + '.' + randomUUID();
          fs.copyFileSync(target + '.previous', tmp, fs.constants.COPYFILE_EXCL);
          fs.renameSync(tmp, target);
        }
      }
      if (loaded) {
        await service.start();
        await verify(false);
      }
    } catch (rollback) {
      throw new RecoveryRequired([cause, rollback], 'Rollback unverified. Maintenance lock retained. Inspect LaunchAgent and .previous files.');
    }
    if (!loaded && previous.every(Boolean))
      throw Error('Installation failed. Previous files restored. The LaunchAgent was already stopped and remains offline. Restart it locally after checking the restored configuration.', { cause });
    throw Error('Installation failed. Previous state restored.', { cause });
  }
}
