import fs from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

// Only inspect the new CLI conversation identified by the provider's stream.
// Never follow a path quoted by a participant, or scan other conversations.
export function visualReply(id, session, started, home = homedir()) {
  if (
    !['chatgpt', 'gemini'].includes(id) ||
    typeof session !== 'string' ||
    !/^[a-z0-9][a-z0-9_-]{7,127}$/i.test(session) ||
    !Number.isFinite(started)
  )
    return;
  const base =
    id === 'chatgpt'
      ? join(home, '.codex', 'generated_images')
      : join(home, '.gemini', 'antigravity-cli', 'brain');
  const dir = resolve(base, session);
  try {
    if (fs.realpathSync(dir) !== dir || !fs.statSync(dir).isDirectory()) return;
    const files = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && /^[\w.-]+\.(png|jpe?g|webp)$/i.test(e.name))
      .map((e) => ({ name: e.name, time: fs.lstatSync(join(dir, e.name)).mtimeMs }))
      .filter((f) => f.time >= started - 1000)
      .sort((a, b) => b.time - a.time);
    for (const f of files) {
      const fd = fs.openSync(
        join(dir, f.name),
        fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
      );
      try {
        const st = fs.fstatSync(fd);
        if (
          !st.isFile() ||
          st.nlink !== 1 ||
          st.size > 4_000_000 ||
          st.mtimeMs !== f.time ||
          st.birthtimeMs < started - 1000
        )
          continue;
        const bytes = Buffer.alloc(st.size);
        if (fs.readSync(fd, bytes) !== st.size) continue;
        const type =
          bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
            ? 'png'
            : bytes.subarray(0, 3).toString('hex') === 'ffd8ff'
              ? 'jpeg'
              : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
                ? 'webp'
                : null;
        if (type)
          return { name: id + '-design.' + type, mime: 'image/' + type, image: bytes.toString('base64') };
      } finally {
        fs.closeSync(fd);
      }
    }
  } catch {
    /* No compatible artifact. Keep the provider's text reply. */
  }
}
