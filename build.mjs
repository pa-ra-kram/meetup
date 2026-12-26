import { build } from 'esbuild';
import { copyFileSync } from 'node:fs';
await build({
  entryPoints: ['src/app.tsx'],
  bundle: true,
  outfile: 'dist/app.js',
  minify: true,
  target: 'safari17',
  define: { 'process.env.NODE_ENV': '"production"' },
});
for (const f of ['index.html', 'icon.svg']) copyFileSync('src/' + f, 'dist/' + f);
