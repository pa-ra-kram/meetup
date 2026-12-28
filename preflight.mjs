// Exercise candidate startup with an isolated database and a disposable proxy identity.
import { fork } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { probeState } from './probe.mjs';

export async function preflight(home, candidate, backup) {
  const dir = fs.mkdtempSync(join(home, 'candidate-'));
  try {
    fs.copyFileSync(backup, join(dir, 'meetup.sqlite'));
    fs.writeFileSync(
      join(dir, '.lan.json'),
      JSON.stringify({
        origin: 'https://candidate.invalid',
        owner: 'preflight',
        key: randomBytes(32).toString('hex'),
      }),
      { mode: 0o600 },
    );
    const child = fork(import.meta.filename, [join(home, 'releases', candidate.id, 'server.mjs')], {
      cwd: dir,
      env: { ...process.env, MEETUP_HOME: dir, MEETUP_RELEASE: candidate.id },
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      timeout: 30000,
      killSignal: 'SIGKILL',
    });
    const [code] = await once(child, 'exit');
    if (code !== 0) throw Error('Candidate startup failed. Current version retained.');
    const db = new DatabaseSync(join(dir, 'meetup.sqlite'), { readOnly: true });
    try {
      if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok')
        throw Error('Candidate database check failed.');
      db.prepare('ATTACH DATABASE ? AS original').run(backup);
      if (
        db.prepare('PRAGMA user_version').get().user_version !==
          db.prepare('PRAGMA original.user_version').get().user_version ||
        db
          .prepare(
            'SELECT 1 FROM original.records o LEFT JOIN main.records m ON m.id=o.id WHERE m.id IS NULL OR m.value<>o.value LIMIT 1',
          )
          .get()
      )
        throw Error('Database migration requires a manual rollback plan.');
    } finally {
      db.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
if (process.argv[1] === import.meta.filename && process.send) {
  const { start } = await import(pathToFileURL(process.argv[2]));
  // The backend constructs its local Host from the requested port. Port 0
  // is fine here because the authenticated probe uses the HTTPS host.
  const service = start(0);
  await once(service, 'listening');
  try {
    const { port } = service.address();
    await probeState(process.env.MEETUP_HOME, port);
  } finally {
    service.stop();
  }
}
