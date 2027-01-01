import fs from 'node:fs';
import { join, extname } from 'node:path';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { proposedFiles, readTree, snapshotId, runCheck } from './workspace.mjs';

const home = join(homedir(), 'Library/Application Support/Meetup Browser');
const install = join(home, '1.66.1');
const virtual = 'https://workspace.invalid';
export function sites(service, file = join(home, 'origins.json')) {
  const st = fs.lstatSync(file, { throwIfNoEntry: false });
  if (st && (!st.isFile() || st.uid !== process.getuid() || st.nlink !== 1 || st.mode & 0o077))
    throw Error('Use a private origins.json owned by the service account.');
  const list = st ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
  if (!Array.isArray(list)) throw Error('Expected an array of allowed sites.');
  return [
    ...new Set(
      [service, ...list].filter((s) => {
        try {
          return s === new URL(s).origin && s.startsWith('https://') && s !== virtual;
        } catch {
          return false;
        }
      }),
    ),
  ];
}

export function journey(value, allowed = []) {
  const { entry, site = '', steps = '', mobile = false } = value || {};
  if (
    typeof steps !== 'string' ||
    steps.length > 3000 ||
    typeof entry !== 'string' ||
    entry.length > 500 ||
    !entry ||
    entry.startsWith('/') ||
    entry.split('/').some((s) => !s || s.startsWith('.')) ||
    /[?#%:\\\u0000-\x1f]/.test(entry) ||
    (site ? !allowed.includes(site) : !/\.html?$/i.test(entry))
  )
    throw Error('Choose an HTML file or an approved live page.');
  const actions = steps
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean);
  if (
    actions.length > 16 ||
    actions.some(
      (s) => s.length > 300 || !(/^(click|expect|visible) .+$/.test(s) || /^fill .+ = .+$/.test(s)),
    )
  )
    throw Error('Use up to 16 lines of click, fill, visible or expect steps.');
  if (value.compiled && site) throw Error('Build previews require a local project.');
  return {
    entry,
    site,
    steps: actions.join('\n'),
    mobile: mobile === true,
    ...(value.compiled === true ? { compiled: true } : {}),
  };
}
function buildAssets(dir) {
  const assets = new Map();
  let bytes = 0,
    count = 0;
  function walk(rel) {
    if (!fs.lstatSync(join(dir, rel)).isDirectory()) throw Error('Expected a dist folder.');
    for (const item of fs.readdirSync(join(dir, rel), { withFileTypes: true })) {
      if (++count > 2500) throw Error('Too many preview assets.');
      const path = join(rel, item.name);
      if (item.name.startsWith('.') || item.isSymbolicLink()) continue;
      if (item.isDirectory()) walk(path);
      if (!item.isFile() || !/\.(html?|m?js|css|svg|json)$/i.test(path)) continue;
      const file = join(dir, path),
        stat = fs.lstatSync(file);
      if (stat.nlink !== 1 || (bytes += stat.size) > 20000000) throw Error('Unsupported preview asset.');
      assets.set(path, fs.readFileSync(file, 'utf8'));
    }
  }
  walk('');
  return assets;
}

export async function runBrowser(project, batch, value, signal, service) {
  const plan = journey(value, sites(service));
  let files = plan.site ? null : proposedFiles(readTree(project.root), batch || { changes: [] });
  const source = files && snapshotId(files);
  if (plan.compiled) {
    const check = await runCheck(
      project,
      null,
      'build',
      signal,
      false,
      (dist) => {
        files = buildAssets(dist);
      },
      files,
    );
    if (!check.ok || check.snapshot !== source)
      throw Error('Preview build failed or source changed. See Run checks for diagnostics.');
  }
  if (files && !files.has(plan.entry)) throw Error('The page is unavailable in this snapshot.');
  const origin = plan.site || virtual;
  const url = new URL(plan.entry === 'index.html' && plan.site ? '/' : '/' + plan.entry, origin);
  const library = join(install, 'node_modules/playwright-core/index.mjs');
  if (!fs.existsSync(library)) throw Error('Install the browser runner on this device.');
  const { chromium } = await import(pathToFileURL(library).href);
  const shell = join(
    install,
    'browsers/chromium_headless_shell-1260/chrome-headless-shell-mac-arm64/chrome-headless-shell',
  );
  signal.throwIfAborted();
  const browser = await chromium.launch({
    headless: true,
    chromiumSandbox: true,
    timeout: 12000,
    ...(fs.existsSync(shell) ? { executablePath: shell } : { channel: 'chrome' }),
    args: [
      '--disable-background-networking',
      '--disable-quic',
      '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
      ...(files ? ['--host-resolver-rules=MAP * ~NOTFOUND'] : []),
    ],
  });
  const stop = () => void browser.close().catch(() => {});
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(28000)]);
  deadline.addEventListener('abort', stop, { once: true });
  const viewport = plan.mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 };
  const lines = [],
    errors = [];
  let screenshot,
    ok = false,
    requests = 0,
    blocked = 0;
  try {
    deadline.throwIfAborted();
    const context = await browser.newContext({
      viewport,
      acceptDownloads: false,
      serviceWorkers: 'block',
      permissions: [],
    });
    context.setDefaultTimeout(3500);
    await context.routeWebSocket('**/*', (ws) => ws.close());
    const page = await context.newPage();
    context.on('page', (p) => void p.close().catch(() => {}));
    page.on('dialog', (d) => void d.dismiss().catch(() => {}));
    page.on('pageerror', (e) => {
      if (errors.length < 4) errors.push(e.message.slice(0, 200));
    });
    const essential = (req) => ['script', 'stylesheet'].includes(req.resourceType());
    page.on('requestfailed', (req) => {
      if (essential(req) && errors.length < 6) errors.push('Failed to load ' + req.resourceType());
    });
    page.on('response', (res) => {
      if (essential(res.request()) && !res.ok() && errors.length < 6)
        errors.push('Missing ' + res.request().resourceType() + ' / ' + res.status());
    });
    await context.route('**/*', async (route) => {
      try {
        const req = route.request(),
          u = new URL(req.url());
        if (
          ++requests > 120 ||
          u.origin !== origin ||
          req.method() !== 'GET' ||
          u.username ||
          u.password ||
          req.frame() !== page.mainFrame() ||
          req.redirectedFrom()
        ) {
          blocked++;
          return await route.abort();
        }
        if (!files) {
          const res = await route.fetch({ maxRedirects: 0, timeout: 9000 });
          if (res.status() >= 300 && res.status() < 400) {
            blocked++;
            return await route.abort();
          }
          return await route.fulfill({ response: res });
        }
        const name = decodeURIComponent(u.pathname.slice(1) || 'index.html');
        const type = {
          '.html': 'text/html',
          '.htm': 'text/html',
          '.js': 'text/javascript',
          '.mjs': 'text/javascript',
          '.css': 'text/css',
          '.json': 'application/json',
          '.svg': 'image/svg+xml',
        }[extname(name).toLowerCase()];
        if (!type || !files.has(name)) return await route.fulfill({ status: 404, body: '' });
        return await route.fulfill({
          status: 200,
          body: files.get(name),
          contentType: type + '; charset=utf-8',
          headers: {
            'content-security-policy':
              "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-src 'none'",
            'x-dns-prefetch-control': 'off',
          },
        });
      } catch {
        await route.abort().catch(() => {});
      }
    });
    const response = await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 12000 });
    if (!response?.ok()) throw Error('Navigation failed');
    lines.push('Loaded ' + plan.entry + ' / ' + viewport.width + 'px');
    for (const step of plan.steps.split('\n').filter(Boolean)) {
      const index = step.indexOf(' '),
        op = step.slice(0, index),
        value = step.slice(index + 1);
      if (op === 'expect')
        await page.getByText(value, { exact: false }).first().waitFor({ state: 'visible' });
      else {
        const i = value.indexOf(' = '),
          selector = op === 'fill' ? value.slice(0, i) : value;
        const loc = page.locator('css=' + selector);
        if (op === 'fill') await loc.fill(value.slice(i + 3));
        if (op === 'click') await loc.click();
        if (op === 'visible') await loc.waitFor({ state: 'visible' });
      }
      lines.push('Passed ' + op + ' ' + value.split(' = ')[0]);
    }
    await page.waitForTimeout(180);
    if (new URL(page.url()).origin !== origin) throw Error('Page left approved origin');
    lines.push('Title - ' + (await page.title()).slice(0, 140));
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
    if (overflow) errors.push('Horizontal overflow');
    const rendered = await page.evaluate(() => {
      const root = document.querySelector('#root, #app, #__next') || document.body;
      return (
        !!root &&
        (!!root.innerText.trim() ||
          [...root.querySelectorAll('input,button,img,svg,canvas,video')].some(
            (el) => el.getClientRects().length,
          ))
      );
    });
    if (!rendered) errors.push('Page did not render visible content.');
    if (!plan.steps.split('\n').some((step) => /^(expect|visible) /.test(step)))
      errors.push('Unverified. Add an expect or visible assertion.');
    ok = true;
  } catch (e) {
    signal.throwIfAborted();
    errors.push(
      deadline.aborted
        ? 'Time limit reached'
        : 'Failed at step ' + lines.length + ' / ' + String(e.message).split('\n')[0].slice(0, 180),
    );
  } finally {
    try {
      if (!deadline.aborted) {
        const bytes = await browser
          .contexts()[0]
          ?.pages()[0]
          ?.screenshot({ type: 'jpeg', quality: 65, timeout: 2200 });
        if (bytes?.length <= 400000) screenshot = bytes.toString('base64');
      }
    } catch {}
    deadline.removeEventListener('abort', stop);
    await browser.close().catch(() => {});
  }
  signal.throwIfAborted();
  return {
    ok: ok && !errors.length && !deadline.aborted,
    entry: plan.entry,
    site: plan.site,
    snapshot: source || undefined,
    compiled: plan.compiled,
    text: [...lines, ...errors, blocked + ' blocked requests'].join('\n'),
    screenshot,
  };
}
