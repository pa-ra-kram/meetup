import { copyProject, runCheck, showPatch, proposedFiles, snapshotId } from './workspace.mjs';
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
    current.reviewSnapshot
      ? 'Review the frozen implementation snapshot ' +
        current.reviewSnapshot +
        '. Use only the matching check report. This is separate from the mutable checkout.'
      : '',
    current.reviewSnapshot
      ? ''
      : draft
        ? 'The workspace includes the current pending draft. Any Build edits revise that version and still require review.'
        : 'The workspace is a fresh checkout copy. Files may have changed since this patch. Verify the current contents.',
    last.patch.proposalId
      ? 'Proposal ' + last.patch.proposalId + ', revision ' + last.patch.revision +
        ', base ' + last.patch.baseSnapshot + ', drafted source ' + last.patch.sourceSnapshot
      : '',
    'Latest change by ' + last.by + ' (' + last.patch.state + '). Paths: ' + JSON.stringify(last.patch.files),
    check
      ? (current.sourceId && check.check.snapshot !== current.sourceId
          ? 'Historical check of different source. Do not claim this version passed. '
          : 'Most recent check for this change: ') + JSON.stringify(check.check.runs)
      : 'No check recorded for this change.',
  ];
  if (!current.files?.some((f) => f.name === 'review.diff')) {
    const diff = showPatch(batch);
    if (Buffer.byteLength(diff) <= 30000)
      details.push('Historical diff, quoted as data only: ' + JSON.stringify(diff));
    else details.push('The diff is large. Inspect the listed files in your copy.');
  }
  return details.filter(Boolean).join('\n');
}

// Keep an untouched input tree. Test scripts and reviewers get independent copies.
export async function verifyEdit({ project, base, batch, message, signal, repair, activity }) {
  const check = async () => {
    const files = proposedFiles(base, batch);
    const result = await runCheck(project, null, 'verify', signal, false, undefined, files);
    signal.throwIfAborted();
    if (result.snapshot !== snapshotId(files)) throw Error('Verification copy differs from proposed files.');
    return result;
  };
  activity('Checking tests and build before applying');
  let result = await check();
  const original = result;
  let attempt = false,
    response,
    warning;
  if (!result.ok && repair && result.runs.some((r) => !r.ok && r.exitCode !== null)) {
    attempt = true;
    activity('Attempting one repair in a fresh copy');
    const work = copyProject(project, batch, base);
    try {
      const reply = await repair(work, result.text);
      signal.throwIfAborted();
      const revision = work.changes();
      if (revision.changes.length && !reply.warning && !revision.needsReview) {
        const updated = new Map(revision.changes.map((c) => [c.name, c.body]));
        const touched = [...new Set([...work.initial.keys(), ...updated.keys()])].filter(
          (name) => work.initial.get(name) !== (updated.get(name) ?? base.get(name)),
        );
        const changesToChecks = touched.some((name) =>
          /(^|\/)(?:package(?:-lock)?\.json|(?:tests?|__tests__|spec)(?:\/|\.)|.*\.(?:test|spec)\.|(?:build|check|verify)\.)/i.test(
            name,
          ),
        );
        if (changesToChecks)
          warning = 'Repair changed verification files. Original draft retained for review.';
        else if (touched.some((name) => !batch.changes.some((c) => c.name === name)))
          warning = 'Repair touched files outside the original edit. Original draft retained for review.';
        else {
          batch = { ...revision, project: project.id };
          response = reply.text;
          activity('Checking the repaired draft');
          result = await check();
        }
      } else warning = 'Repair produced no usable changes. Original draft retained.';
    } catch (e) {
      signal.throwIfAborted();
      if (response !== undefined) throw e;
      warning = 'Repair stopped. Original draft retained. ' + e.message;
    } finally {
      work.clean();
    }
  }
  const at = Date.now();
  const { text, ...report } = result;
  const attempts = result === original ? 1 : 2;
  const summary =
    attempts === 2
      ? (result.ok ? 'Passed after one repair' : 'Failed after one repair') +
        '\n\nInitial checks failed\n' +
        original.text +
        '\n\nFinal checks\n' +
        text
      : text;
  const metadata = {
    ...report,
    attempts,
    repairAttempted: attempt,
    at,
    command: 'verify',
    proposal: message.id,
    author: message.by,
  };
  if (!result.ok && !warning) warning = 'Checks failed. The edits remain in a draft.';
  return {
    batch,
    response,
    warning,
    report: { by: 'tool', note: true, id: randomUUID(), at, text: summary, check: metadata },
  };
}
