// Keep original indices for edit guards, replies and history navigation.
export function chatRows(messages, developer, target) {
  const rows = [];
  for (const [index, message] of messages.entries()) {
    const routine = !developer && message.by === 'tool' && message.id !== target &&
      !message.pinned && !message.warning && !message.error && !message.request &&
      !message.patch && !message.historical && message.status !== 'failed';
    const label = routine && (message.check
      ? message.check.ok === true && 'Checks passed'
      : message.text.startsWith('Applied ') && 'Changes applied');
    const previous = rows.at(-1);
    if (label && previous?.label) {
      previous.end = index + 1;
      if (previous.label !== label) previous.label = 'Changes applied and checks passed';
    } else {
      rows.push({ index, end: index + 1, label: label || '' });
    }
  }
  return rows;
}

// Count all assigned reviewers in the latest round, including anyone who
// failed before loading the snapshot. A correction may reuse the same bytes.
export function reviewProgress(user, turns) {
  if (user.mode !== 'team' || user.access !== 'build' || !user.targets?.length) return;
  const assigned = new Set(user.targets.slice(1));
  const start = turns.findLastIndex(m => m.by === user.targets[0] && !['integration','planner'].includes(m.role));
  const snapshot = turns[start]?.patch?.sourceSnapshot;
  if (!assigned.size || !snapshot) return;
  const approvals = new Set();
  for (const m of turns.slice(start + 1)) {
    if (assigned.has(m.by) && m.role === 'reviewer' && m.snapshot === snapshot &&
        m.status === 'done' && m.verdict === 'APPROVE') approvals.add(m.by);
  }
  return { approved: approvals.size, total: assigned.size };
}

// Display only. Exit status comes from the runner, never from command output.
export function checkSummary(check, text) {
  const runs = check.runs || [];
  const final = check.attempts === 2 ? text.split('\n\nFinal checks\n').at(-1) : text;
  const counts = {};
  for (const [, key, value] of final.matchAll(/^(?:#|\u2139)\s+(pass|fail|skipped)\s+(\d+)\s*$/gm))
    counts[key] = value;
  const parts = runs.map(run => {
    const tests = ['npm', 'node'].includes(run.command);
    const name = tests ? 'Tests' : run.command === 'build' ? 'Build' : run.command;
    const verdict = name + (run.ok ? ' passed' : ' failed');
    return tests && counts.pass && counts.fail && counts.skipped
      ? verdict + ' (' + counts.pass + ' passed, ' + counts.fail + ' failed, ' + counts.skipped + ' skipped)'
      : verdict;
  });
  if (!parts.length || (!check.ok && runs.every(run => run.ok)))
    parts.unshift(check.ok ? 'Checks passed' : 'Checks incomplete');
  if (check.attempts === 2) parts.push('After one repair');
  return parts.join(' / ');
}

export async function waitForRelease(version, expected, previous, pause) {
  for (let i = 0; i < 60; i++) {
    await pause();
    const state = await version().catch(() => null);
    if (!state?.release || state.updating) continue;
    if (state.release === expected) return;
    if (state.release === previous)
      throw Error('The previous version is running again. Check the startup log before retrying.');
    throw Error('A different version is running. Reload Meetup to check it.');
  }
  throw Error('Restart could not be verified. Check the login service and the server log.');
}

export function hasDrafts(active, current, saved) {
  const unsent = d => !!(d.draft || d.files?.length || d.edit || d.quote || d.review || d.independent || d.once);
  return unsent(current) || Object.entries(saved).some(([id, d]) => id !== active && unsent(d));
}

export function canRestart(update) {
  return !!(update?.revision && update.current && update.changed?.length && !update.blocked && !update.error);
}

export function safeToReload(unsent, sending, modal, modalRoom, active, updateRoom) {
  return !unsent && !sending && active === updateRoom &&
    (!modal || (modal === 'Changes' && modalRoom === active));
}

// Only the original profile can initiate a local restart. Never switch a
// family tab into that profile or select it implicitly on a fresh visit.
export function profileOnReload(entry) {
  return entry?.meetupProfile === 'default' ? 'default' : '';
}

// A retry is a new turn. Derive its review status without rewriting the
// original run or transferring verdicts between revisions with identical bytes.
export function reviewRecovery(user, messages) {
  if (!user?.retryOf || !user.run?.finished) return;
  const attempt = messages.find(m=>m.parent===user.id && m.role==='reviewer');
  if (!attempt?.reviewDraft) return;
  const draft = messages.find(m=>m.id===attempt.reviewDraft && m.patch);
  const task = draft && messages.find(m=>m.id===draft.parent && m.run);
  if (!task || task.run.project!==user.run.project || task.workspaceKey!==user.workspaceKey) return;
  const snapshot=draft.patch.sourceSnapshot;
  const round=messages.slice(messages.indexOf(draft)+1,messages.indexOf(attempt)+1);
  const reviewers=task.targets.slice(1).map(by=>{
    const reply=round.findLast(m=>m.by===by && m.role==='reviewer' &&
      (m.reviewDraft || m.baseDraft)===draft.id);
    const verdict=(snapshot && reply?.snapshot===snapshot && reply.status==='done' &&
      !reply.warning && !reply.request && reply.verdict) || 'unconfirmed';
    return {by,verdict};
  });
  if (!reviewers.length) return;
  const approved=reviewers.filter(m=>m.verdict==='APPROVE').length;
  const stage=reviewers.some(m=>m.verdict==='unconfirmed')?'Needs attention':
    approved!==reviewers.length?'Changes requested':
    draft.patch.state==='pending'?'Reviewed / awaiting apply':'Reviewed / '+draft.patch.state;
  return {stage,draft,original:task.id,reviewers,approved,total:reviewers.length};
}

const verdictLabels = { APPROVE:'Approved', CHANGES_REQUIRED:'Changes requested', READY:'Plan ready', BLOCKED:'Needs your input' };

// Clean only recognized machine output. Keep the stored text and developer view intact.
export function readableReply(m) {
  if (m.status!=='done' || m.historical || m.by==='user' || m.by==='tool') return m.text;
  let text=m.text;
  if (m.request) text=text.replace(/(?:^|\n)```meetup\s*\n[\s\S]*?\n```\s*$/, '');
  if (m.taskSuggestion) text=text.replace(/^Suggested task:\s*\{[^\n]{1,1500}\}\s*$/im, '');
  if (m.suggestion) text=text.replace(/^Suggested memory:\s*(.+)$/im, '');
  const end=text.trimEnd().split('\n').at(-1)?.trim();
  const known=m.role==='reviewer' && m.verdict===end && ['APPROVE','CHANGES_REQUIRED'].includes(end) ||
    m.role==='planner' && !m.warning && ['BLOCKED','READY'].includes(end);
  if (known) {
    const body=text.trimEnd().split('\n').slice(0,-1).join('\n').trimEnd();
    return (body ? body+'\n\n' : '')+'**'+verdictLabels[end]+'**';
  }
  return text.trim() || (m.request?'Action requested':m.suggestion?'Memory suggestion':m.taskSuggestion?'Task update':text);
}

export function reviewStage(draft, turns) {
  if (!draft?.patch?.sourceSnapshot || draft.patch.state!=='pending') return 'Awaiting review';
  const reviews=turns.filter(m=>m.role==='reviewer' && (m.reviewDraft || m.baseDraft)===draft.id);
  const valid=m=>m.status==='done' && !m.warning && !m.request && m.snapshot===draft.patch.sourceSnapshot;
  if (reviews.some(m=>valid(m) && m.verdict==='CHANGES_REQUIRED')) return 'Changes requested';
  if (reviews.length && reviews.every(m=>valid(m) && m.verdict==='APPROVE')) return 'Reviewed / awaiting apply';
  return 'Awaiting review';
}

export function resolvedReviews(messages) {
  const resolved=new Set();
  for (const user of messages) {
    if (user.by!=='user' || !user.retryOf) continue;
    const recovered=reviewRecovery(user,messages);
    if (!recovered) continue;
    const {draft,reviewers}=recovered;
    if (reviewers.every(m=>m.verdict==='APPROVE')) resolved.add(draft.id);
    const prior=messages.find(m=>m.id===user.retryOf);
    const answer=messages.find(m=>m.parent===user.id && m.role==='reviewer');
    if (prior?.role==='reviewer' && (prior.reviewDraft||prior.baseDraft)===draft.id &&
        prior.by===answer.by && reviewers.some(m=>m.by===prior.by && m.verdict!=='unconfirmed'))
      resolved.add(prior.id);
  }
  return resolved;
}
