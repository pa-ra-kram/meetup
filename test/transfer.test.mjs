import { readExport } from '../export-reader.mjs';
import { transferPlan } from '../transfer.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
test('read only visible conversation text and follow the selected branch', () => {
  const node = (role, s, parent) => ({
    parent,
    message: { author: { role }, content: { content_type: 'text', parts: [s] } },
  });
  const data = readExport(
    JSON.stringify([
      {
        id: 'a',
        current_node: 'a',
        mapping: {
          a: node('assistant', 'answer', 'b'),
          b: node('user', 'question', 's'),
          s: node('system', 'internal'),
          unused: node('user', 'wrong'),
        },
      },
    ]),
  );
  assert.deepEqual(
    data.chats[0].messages.map((m) => m.text),
    ['question', 'answer'],
  );
  const lines = [
    { type: 'session_meta', payload: { id: 'session' } },
    { type: 'event_msg', payload: { type: 'user_message', message: 'first' } },
    {
      type: 'event_msg',
      payload: {
        type: 'item_completed',
        item: { type: 'AgentMessage', content: [{ type: 'Text', text: 'second' }] },
      },
    },
    { type: 'response_item', payload: { type: 'function_call_output', output: 'hidden' } },
  ];
  const session = readExport(
    lines.map((x) => JSON.stringify({ ...x, timestamp: new Date().toISOString() })).join('\n'),
  );
  assert.deepEqual(
    session.chats[0].messages.map((m) => m.text),
    ['first', 'second'],
  );
  session.chats[0].messages[0].text = 'a'.repeat(110000);
  const copy = transferPlan(session, { id: 'p' }, []).copies[0];
  assert.equal(copy.compact.through, copy.messages[0].id);
  assert.equal(copy.messages[0].text.length, 110000);
});
