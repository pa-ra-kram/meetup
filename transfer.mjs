import { createHash, randomUUID } from 'node:crypto';
import { extractSummary } from './core.mjs';

// Input is data, never a saved Meetup room. Do not restore routes, requests,
// permissions, images, checkout paths, tool traces or pending actions.
export function transferPlan(bundle, project, rooms) {
  if (
    bundle?.version !== 1 ||
    !Array.isArray(bundle.chats) ||
    !bundle.chats.length ||
    bundle.chats.length > 200 ||
    !project?.id
  )
    throw Error('Select a destination project and a version 1 conversation export (1-200 chats).');
  const seen = new Set();
  const copies = [],
    summary = [];
  for (const chat of bundle.chats) {
    if (
      !['codex', 'chatgpt'].includes(chat?.source) ||
      typeof chat.id !== 'string' ||
      !/^[-\w]{1,128}$/.test(chat.id) ||
      !Array.isArray(chat.messages) ||
      !chat.messages.length ||
      chat.messages.length > 10000 ||
      typeof chat.title !== 'string' ||
      !chat.title.trim()
    )
      throw Error('Invalid chat in export.');
    const key = chat.source + '/' + chat.id;
    if (seen.has(key)) throw Error('Duplicate conversation in export.');
    seen.add(key);
    const title = chat.title.trim().replace(/\s+/g, ' ').slice(0, 150);
    const messages = chat.messages.map((m) => {
      if (
        !['user', 'chatgpt'].includes(m?.by) ||
        !Number.isSafeInteger(m.at) ||
        m.at < 0 ||
        m.at > 8640000000000000 ||
        typeof m.text !== 'string' ||
        !m.text.length ||
        m.text.length > 200000
      )
        throw Error('Invalid message in ' + title);
      return {
        by: m.by,
        at: m.at,
        text: m.text,
        ...(m.progress === true ? { progress: true } : {}),
        historical: true,
      };
    });
    const digest = createHash('sha256').update(JSON.stringify(messages)).digest('hex');
    const prior = rooms.find((r) => r.imported?.key === key);
    if (prior && (prior.project !== project.id || prior.imported.digest !== digest))
      throw Error(
        'Previously imported conversation differs or belongs to another project: ' +
          title +
          '. Original preserved.',
      );
    summary.push({ title, key, digest, count: messages.length, existing: !!prior });
    if (prior) continue;
    for (const m of messages) m.id = randomUUID();
    const room = {
      id: randomUUID(),
      title,
      project: project.id,
      rules: '',
      updated: Math.max(...messages.map((m) => m.at)),
      messages,
      imported: { key, digest, count: messages.length },
    };
    // Keep originals searchable. Bound only the context supplied to the next turn.
    let size = 0,
      cut = messages.length;
    while (cut && (size += Buffer.byteLength(messages[cut - 1].text) + 160) <= 95000) cut--;
    if (cut)
      room.compact = {
        through: messages[cut - 1].id,
        text: extractSummary(messages.slice(0, cut)),
        automatic: true,
      };
    copies.push(room);
  }
  const revision = createHash('sha256')
    .update(JSON.stringify([project.id, project.workspaceKey, summary]))
    .digest('hex');
  return { preview: { summary, revision }, copies };
}
