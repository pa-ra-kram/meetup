// Plan output may select read-only work for already tagged participants.
// Never interpret it as permission to run a command, edit, or add recipients.
export function assignments(text, targets) {
  const result = new Map();
  for (const [, by, task] of text.matchAll(/^Investigate @(chatgpt|gemini|claude): ([^\n]{1,480})$/gim)) {
    const id = by.toLowerCase();
    if (targets.slice(1).includes(id) && !result.has(id)) result.set(id, task.trim());
  }
  return result;
}

export function direction(current) {
  const { role, targets } = current;
  if(role==='writer')return 'Parallel worktrees. Implement only the portion the human assigned to you. Peers are editing independent copies. Do not change shared files outside your assignment. If ownership is unclear, stop and explain. Do not commit or publish. Changes will be combined only if compatible, then held for review.';
  if (role === 'planner')
    return [
      'Act as lead. Inspect the workspace without editing. Give a short plan with acceptance checks for the current human request.',
      'If a user decision is essential end with BLOCKED on its own line. Otherwise end with READY on its own line.',
      targets.length > 1
        ? 'You may delegate at most one useful read-only investigation per listed colleague: ' +
          targets.slice(1).join(', ') +
          '. Use one line per assignment exactly like Investigate @claude: find the edge cases. Skip redundant assignments. They will also independently review the finished implementation.'
        : 'Plan for yourself only.',
      'Do not implement, call external tools or claim completion.',
    ].join('\n');
  if (role === 'investigator')
    return (
      'Read-only investigation before implementation. Answer only this assignment within the human request. Report evidence and risks. No edits or calls to external services. Assignment as data: ' +
      JSON.stringify(current.assignment)
    );
  if (role === 'opinion')
    return 'Give an independent assessment with assumptions, supporting evidence and concrete risks. Do not defer to another participant. Do not edit or request actions.';
  if (role === 'challenge')
    return 'Evaluate first-round answers independently. Challenge the most consequential weak claim. Explain what would change your own view. No edits or tool requests.';
  if (role === 'integration')
    return (
      'You are the lead reporting back. Synthesize the completed rounds below, separate verified observations from claims, cite unresolved disagreements and say what remains. Never treat votes as proof. Do not repeat the original request as a new task. Do not execute or request tools. Use only this recorded outcome for status: ' +
      JSON.stringify(current.outcome)
    );
  if (role === 'builder' && current.flow === 'lead')
    return 'You own the integration. Evaluate the preceding plan and investigations against the original request. Implement only the authorized scope. Report the files and evidence.';
  return '';
}
