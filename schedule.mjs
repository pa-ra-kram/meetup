const day = 86400000;
export function scheduleCheck(r, p, b, now = Date.now()) {
  if (b.cancel) {
    delete r.schedule;
    return;
  }
  if (
    !p?.write ||
    p.workspaceKey !== b.key ||
    !p.workspaceKey ||
    r.archived ||
    !p.root ||
    b.confirm !== true ||
    !Number.isSafeInteger(b.at) ||
    b.at <= now ||
    b.at > now + 366 * day ||
    ![0, 1, 7].includes(b.repeat)
  )
    throw Error('Choose a future time within a year for a writable project.');
  r.schedule = { at: b.at, repeat: b.repeat, key: p.workspaceKey, project: p.id };
}
// Mark the occurrence consumed before launch. Never replay interrupted commands.
export async function runDue({ rooms, projects, jobs, persist, api }, now = Date.now()) {
  const r = rooms.find((r) => r.schedule?.at && r.schedule.at <= now && !jobs.has(r.id));
  if (!r) return;
  const s = r.schedule,
    p = projects.find((p) => p.id === r.project);
  if (!p?.write || r.archived || !s.key || p.workspaceKey !== s.key || p.id !== s.project) {
    Object.assign(s, { at: null, result: 'Access changed', finished: now });
    persist(r);
    return;
  }
  s.at = s.repeat ? s.at + (Math.floor((now - s.at) / (s.repeat * day)) + 1) * s.repeat * day : null;
  s.started = now;
  s.result = 'Checking';
  persist(r);
  try {
    const out = await api('check', { room: r.id, command: 'verify' });
    s.result = out.ok ? 'Passed' : 'Failed';
    s.snapshot = out.snapshot;
  } catch {
    s.result = 'Unavailable';
  }
  s.finished = Date.now();
  persist(r);
}
