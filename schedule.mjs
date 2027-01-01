import { recipients, ids } from './core.mjs';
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
  const kind = b.kind ?? 'verify';
  if (!['verify', 'browser', 'plan', 'build'].includes(kind)) throw Error('Unknown scheduled job.');
  const job = { kind, at: b.at, repeat: b.repeat, key: p.workspaceKey, project: p.id };
  if (kind === 'browser') {
    if (!r.browserPlan || JSON.stringify(r.browserPlan) !== JSON.stringify(b.plan))
      throw Error('Run the browser check and review the saved steps first.');
    job.plan = structuredClone(r.browserPlan);
  }
  if (kind === 'plan' || kind === 'build') {
    if (
      !ids.includes(b.by) ||
      typeof b.task !== 'string' ||
      !b.task.trim() ||
      b.task.length > 4000 ||
      recipients(b.task).length ||
      b.useQuota !== true
    )
      throw Error('Choose one participant, confirm quota and enter a task without mentions.');
    job.by = b.by;
    job.task = b.task.trim();
  }
  r.schedule = job;
}
// Mark the occurrence consumed before launch. Never replay interrupted commands.
export async function runDue({ rooms, projects, jobs, persist, api, scheduledTurn }, now = Date.now()) {
  const r = rooms.find((r) => (r.schedule?.retryAt || (r.schedule?.at && r.schedule.at <= now)) && !jobs.has(r.id));
  if (!r) return;
  const s = r.schedule,
    p = projects.find((p) => p.id === r.project);
  if (!p?.write || r.archived || !s.key || p.workspaceKey !== s.key || p.id !== s.project) {
    delete s.retryAt;
    Object.assign(s, { at: null, result: 'Access changed', finished: now });
    persist(r);
    return;
  }
  if (!s.retryAt || (s.at && s.at<=now)) s.at = s.repeat ? s.at + (Math.floor((now - s.at) / (s.repeat * day)) + 1) * s.repeat * day : null;
  delete s.retryAt;
  delete s.finished;
  delete s.snapshot;
  s.started = now;
  s.result = 'Checking';
  persist(r);
  try {
    if (s.kind === 'plan' || s.kind === 'build') {
      if (r.draftId || r.messages.some((m) => ['pending','uncertain'].includes(m.patch?.state) || (m.request && !m.executed))) {
        s.result = 'Pending review';
        s.finished = Date.now();
        persist(r);
        return;
      }
      scheduledTurn(r, s);
      return; // Completion is recorded by the run's finalizer.
    }
    const out =
      s.kind === 'browser'
        ? await api('browserCheck', {
            room: r.id,
            project: p.id,
            key: s.key,
            plan: s.plan,
            confirm: true,
            scheduled: true,
          })
        : await api('check', { room: r.id, command: 'verify' });
    s.result = out.ok ? 'Passed' : 'Failed';
    s.snapshot = out.snapshot;
  } catch {
    s.result = 'Unavailable';
  }
  s.finished = Date.now();
  persist(r);
}
