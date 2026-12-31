// Decode locally. Only selected visible text is sent to Meetup.
export function readExport(text) {
  if (text.trimStart().startsWith('[')) {
    const chats = [];
    for (const c of JSON.parse(text)) {
      if (!c.mapping || !c.current_node) continue;
      const messages = [],
        seen = new Set();
      let key = c.current_node;
      while (key) {
        if (seen.has(key) || !Object.hasOwn(c.mapping, key)) throw Error('Invalid conversation path.');
        seen.add(key);
        const node = c.mapping[key],
          m = node.message,
          role = m?.author?.role;
        if (
          ['user', 'assistant'].includes(role) &&
          !m.metadata?.is_visually_hidden_from_conversation &&
          (!m.recipient || m.recipient === 'all') &&
          ['text', 'multimodal_text'].includes(m.content?.content_type)
        ) {
          const body = m.content.parts.filter((x) => typeof x === 'string').join('\n');
          if (body)
            messages.push({
              by: role === 'user' ? 'user' : 'chatgpt',
              at: Math.round((m.create_time || c.create_time || 0) * 1000),
              text: body,
            });
        }
        key = node.parent;
      }
      if (messages.length)
        chats.push({
          id: c.conversation_id || c.id,
          title: c.title || 'Untitled conversation',
          source: 'chatgpt',
          messages: messages.reverse(),
        });
    }
    return { version: 1, chats };
  }
  try {
    const data = JSON.parse(text);
    if (data.version === 1 && Array.isArray(data.chats)) return data;
  } catch {}
  let id;
  const messages = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const entry = JSON.parse(line),
      m = entry.payload;
    if (entry.type === 'session_meta') {
      if (id) throw Error('Use one session per file.');
      id = m.id;
    }
    if (entry.type !== 'event_msg') continue;
    const item = m.type === 'item_completed' ? m.item : null;
    const user = item?.type === 'UserMessage' || m.type === 'user_message';
    if (!user && item?.type !== 'AgentMessage' && m.type !== 'agent_message') continue;
    const body = item
      ? item.content
          .filter((x) => ['text', 'Text'].includes(x.type))
          .map((x) => x.text)
          .join('\n')
      : m.message;
    if (body) messages.push({ by: user ? 'user' : 'chatgpt', at: Date.parse(entry.timestamp), text: body });
  }
  if (!id || !messages.length) throw Error('No supported conversation text found.');
  return {
    version: 1,
    chats: [
      {
        id,
        source: 'codex',
        title: messages.find((m) => m.by === 'user')?.text.slice(0, 72) || 'Imported chat',
        messages,
      },
    ],
  };
}
