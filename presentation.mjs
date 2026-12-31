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
