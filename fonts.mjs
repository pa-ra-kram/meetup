import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Bundle only the Latin faces in the existing stylesheet. Keep font licenses
// with the distributed bytes, even in a minified standalone installation.
export function fontStyles() {
  const faces = [
    ['Plex', '@fontsource-variable/ibm-plex-sans', 'ibm-plex-sans-latin-wght-normal', '100 700'],
    ['News', '@fontsource-variable/newsreader', 'newsreader-latin-wght-normal', '200 800'],
    ['Mono', '@fontsource/ibm-plex-mono', 'ibm-plex-mono-latin-400-normal', '400'],
  ];
  const licenses = new Set();
  const css = faces.map(([name, pkg, face, weight]) => {
    const dir = join(import.meta.dirname, 'node_modules', pkg);
    licenses.add(readFileSync(join(dir, 'LICENSE'), 'utf8'));
    const bytes = readFileSync(join(dir, 'files', face + '.woff2'), 'base64');
    return `@font-face{font-family:${name};font-display:swap;font-weight:${weight};src:url(data:font/woff2;base64,${bytes}) format('woff2')}`;
  });
  return ['/*!', ...licenses, '*/', ...css].join('\n');
}
