import { build } from 'esbuild';
import { fontStyles } from './fonts.mjs';
import { copyFileSync, rmSync, writeFileSync } from 'node:fs';
const internal = process.env.MEETUP_INTERNAL === '1';
rmSync('dist/internal', { force: true });
await build({
  entryPoints: ['src/app.tsx'],
  bundle: true,
  banner: { css: fontStyles() },
  outfile: 'dist/app.js',
  minify: true,
  target: 'safari17',
  define: { __MEETUP_INTERNAL__: JSON.stringify(internal), 'process.env.NODE_ENV': '"production"' },
});
for (const f of ['index.html', 'icon.svg']) copyFileSync('src/' + f, 'dist/' + f);
if (internal) writeFileSync('dist/internal', '1', { flag: 'wx' });
