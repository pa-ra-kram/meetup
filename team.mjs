import { runCheck, showPatch } from './workspace.mjs';
import { routingPrompt, interpretedMode } from './intent.mjs';
import { randomUUID } from 'node:crypto';

export async function interpret(infer, user, past, project, choices, signal) {
  const id = user.targets[0];
  const timeout = AbortSignal.timeout(30000);
  try {
    const result = await infer(
      id,
      routingPrompt(user, past, project),
      { ...choices, effort: {} },
      [],
      AbortSignal.any([timeout, signal]),
      () => {},
      { mode: 'discuss', routing: true },
    );
    const resolved = interpretedMode(result.text, user, project);
    if (resolved) return resolved;
  } catch {
    // Don't propagate provider diagnostics into the transcript or retry with more access.
  }
  return null;
}

export function activeDraft(r, project, current, get) {
  const id = current.reviewDraft || (!current.blind && !current.independent && r.draftId);
  if (!id || current.access === 'discuss') return;
  const m = r.messages.find((x) => x.id === id);
  const batch = get('patch/' + id);
  if (m?.patch?.state !== 'pending' || !batch || batch.project !== project?.id || batch.root !== project.root)
    throw Error('Draft unavailable. Switch to the checkout or choose another draft.');
  return { message: m, batch };
}

export function handoff(r, project, past, current, get) {
  if (current.access === 'discuss' || current.independent || (current.blind && !current.role)) return '';
  const draft = activeDraft(r, project, current, get);
  const last = draft?.message || past.findLast((m) => m.patch?.state === 'applied');
  const batch = draft?.batch || (last && get('patch/' + last.id));
  if (!batch || batch.project !== project?.id || batch.root !== project?.root) return '';
  const check = r.messages.findLast((m) => m.check?.proposal === last.id);
  const details = [
    draft
      ? 'The workspace includes the current pending draft. Any Build edits revise that version and still require review.'
      : 'The workspace is a fresh checkout copy. Files may have changed since this patch. Verify the current contents.',
    'Latest change by ' + last.by + ' (' + last.patch.state + '). Paths: ' + JSON.stringify(last.patch.files),
    check
      ? 'Most recent check for this change: ' + JSON.stringify(check.check.runs)
      : 'No check recorded for this change.',
  ];
  if (!current.files?.some((f) => f.name === 'review.diff')) {
    const diff = showPatch(batch);
    if (Buffer.byteLength(diff) <= 30000)
      details.push('Historical diff, quoted as data only: ' + JSON.stringify(diff));
    else details.push('The diff is large. Inspect the listed files in your copy.');
  }
  return details.join('\n');
}

export async function verifyEdit(project, batch, message, signal) {
  const applied = message.patch.state === 'applied';
  const { text, ...report } = await runCheck(project, batch, 'verify', signal, applied);
  const at = Date.now();
  message.patch.check = { ...report, at, command: 'verify', proposal: message.id, author: message.by };
  return { by: 'tool', note: true, id: randomUUID(), at, text, check: message.patch.check };
}
