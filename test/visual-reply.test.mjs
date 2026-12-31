import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { visualReply } from '../visual-reply.mjs';
import { imageCommand } from '../intent.mjs';

test('only an explicit image command at the start or after tags requests generation', () => {
  for (const s of ['/image @gemini test', '@codex @gemini /image test']) assert.ok(imageCommand(s));
  for (const s of ['Use /image', '> /image', '@codex /imagery', '`/image`']) assert.ok(!imageCommand(s));
});
test('image collection is scoped to a fresh provider session with no arbitrary paths or links', (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'visual-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const session = 'example-session-1',
    now = Date.now();
  const dir = join(home, '.codex/generated_images', session);
  fs.mkdirSync(dir, { recursive: true });
  const get = () => visualReply('chatgpt', session, now, home);
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  fs.writeFileSync(join(home, 'private.png'), png);
  fs.symlinkSync(join(home, 'private.png'), join(dir, 'link.png'));
  fs.writeFileSync(join(dir, 'invalid.png'), 'text');
  assert.equal(get(), undefined);
  fs.writeFileSync(join(dir, 'result.png'), png);
  assert.equal(get().image, png.toString('base64'));
  assert.equal(visualReply('chatgpt', session, now + 5000, home), undefined);
  assert.equal(visualReply('chatgpt', '../../..', now, home), undefined);
  assert.equal(visualReply('gemini', session, now, home), undefined);
});
