import { test } from 'node:test';
import assert from 'node:assert/strict';
import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { PassThrough } from 'node:stream';
import { EventEmitter } from 'node:events';

test('terminal provider errors override streamed text even with exit zero', async (t) => {
  let events;
  const original = cp.spawn;
  t.after(() => {
    cp.spawn = original;
    syncBuiltinESMExports();
  });
  cp.spawn = () => {
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
    });
    setImmediate(() => {
      for (const event of events) child.stdout.write(JSON.stringify(event) + '\n');
      child.stdout.end();
      child.emit('close', 0);
    });
    return child;
  };
  syncBuiltinESMExports();
  const { run } = await import('../providers.mjs');
  for (const [id, stream] of Object.entries({
    claude: [
      { type: 'stream_event', event: { delta: { type: 'text_delta', text: 'Partial' } } },
      { type: 'result', is_error: true, result: 'failed' },
    ],
    gemini: [
      { event: 'step_update', step_update: { text_delta: 'Partial' } },
      { event: 'result', result: { status: 'ERROR', error: 'failed' } },
    ],
    chatgpt: [
      { type: 'item.completed', item: { type: 'agent_message', text: 'Partial' } },
      { type: 'turn.failed', error: { message: 'failed' } },
    ],
  })) {
    events = stream;
    await assert.rejects(
      run(id, 'hello', { models: {} }, [], new AbortController().signal, () => {}, {
        dir: process.cwd(),
        mode: 'plan',
      }),
      /failed/,
    );
  }
});
