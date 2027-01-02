import { reviewRecovery } from './presentation.mjs';
import { createHash } from 'node:crypto';
export function pageTarget(project, connections) {
  if (!project?.write || !project.notion) return;
  let url;
  try {
    url = new URL(project.notion);
  } catch {
    return;
  }
  if (!['https://app.notion.com', 'https://www.notion.so', 'https://notion.so'].includes(url.origin)) return;
  const page = url.pathname.replaceAll('-', '').match(/([0-9a-f]{32})\/?$/i)?.[1];
  const connector = connections.find(
    (c) =>
      project.connections?.includes(c.id) &&
      c.url === 'https://mcp.notion.com/mcp' &&
      c.tools?.some((t) => t.name === 'notion-update-page'),
  );
  if (page && connector) return { page, connector };
}

// Summarize recorded events only. Exclude transcript, command output, paths and tool arguments.
export function handoffNote(r, p, connections) {
  const m = r.messages.findLast((m) => m.run?.finished);
  if (!m) throw Error('Complete a task in this chat first.');
  const turns = r.messages.filter((t) => t.parent === m.id);
  const recovery = reviewRecovery(m,r.messages);
  const latest = recovery?.draft || turns.findLast((t) => t.patch);
  const patch = latest?.patch;
  const round = turns.slice(turns.lastIndexOf(latest) + 1);
  // Older records and moved chats may be copied, but never sent to a new project's page.
  const target =
    m.run.project === p.id && m.workspaceKey === p.workspaceKey ? pageTarget(p, connections) : undefined;
  const stage =
    patch && patch.state !== 'pending' && ['Awaiting review','Reviewed / awaiting apply','Changes requested'].includes(m.run.stage) ? patch.state : m.run.stage;
  const lines = [
    '### Development update - ' +
      new Date(m.run.finished).toISOString().slice(0, 16).replace('T', ' ') +
      ' UTC',
    'Run ' + m.id + ' / ' + m.run.device + ' / ' + m.access + ' / ' + (recovery?.stage || stage),
    'Participants - ' + m.targets.join(', '),
    'Elapsed - ' + Math.round((m.run.finished - m.run.started) / 1000) + ' seconds',
  ];
  if(recovery) lines.push('Review retry for run ' + recovery.original + ' / draft ' + latest.id);
  for(const turn of turns.filter(t=>['failed','stopped'].includes(t.status)))
    lines.push('Incomplete - '+turn.by+' / '+(turn.role||'reply')+' / '+turn.status);
  if (latest?.checkout?.head) lines.push('Starting checkout - ' + latest.checkout.head);
  if (patch) {
    lines.push(
      'Change - ' + patch.state + ' / ' + patch.files.length + ' files / revision ' + patch.revision,
    );
    if (patch.sourceSnapshot) lines.push('Source snapshot - ' + patch.sourceSnapshot);
    const check = patch.check;
    lines.push(
      'Verification - ' +
        (patch.sourceSnapshot && check?.snapshot === patch.sourceSnapshot
          ? check.command + ' ' + (check.ok ? 'passed' : 'failed')
          : 'no matching report'),
    );
    if(recovery) {
      for (const t of recovery.reviewers) lines.push(t.by + ' review - ' + t.verdict);
    } else for (const t of round.filter((t) => t.role === 'reviewer'))
      lines.push(
        t.by +
          ' review - ' +
          ((patch.sourceSnapshot && t.snapshot === patch.sourceSnapshot && t.verdict) || 'unconfirmed'),
      );
    if (patch.commit)
      lines.push('Commit - ' + patch.commit + ' / ' + (patch.pushed ? 'push verified' : 'push unconfirmed'));
    if (patch.gitWarning) lines.push('Git needs inspection.');
  }
  lines.push('Deployment and live behavior require separate verification.');
  const content = lines.join('\n');
  const revision = createHash('sha256')
    .update(JSON.stringify([r.id, p.id, p.workspaceKey, target?.page, target?.connector.id, content]))
    .digest('hex');
  return { content, revision, page: target?.page, sent: r.handoffs?.[revision] };
}
export async function publishNote(r, p, connections, b, persist, call) {
  const note = handoffNote(r, p, connections);
  const target = pageTarget(p, connections);
  if (!target || !note.page || b.confirm !== true || note.sent || note.revision !== b.revision)
    throw Error('Handoff unavailable, changed or already submitted. Refresh the preview.');
  (r.handoffs ??= {})[note.revision] = 'Submitted. Check Notion before any retry.';
  persist(r);
  const request = {
    tool: target.connector.name + '.notion-update-page',
    args: {
      page_id: target.page,
      command: 'insert_content',
      position: { type: 'end' },
      content: note.content,
    },
  };
  const result = await call(target.connector, request);
  if (typeof result !== 'string' || JSON.parse(result).error !== false)
    throw Error('No confirmation from Notion. Check the page.');
  r.handoffs[note.revision] = 'Notion acknowledged the update.';
  persist(r);
  return handoffNote(r, p, connections);
}
