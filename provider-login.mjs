// Login subprocesses never enter the conversation runner or its event stream.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { stripVTControlCharacters } from 'node:util';
import { bins, baseEnv, data, status } from './providers.mjs';

const commands = {
  claude: ['auth', 'login', '--claudeai'],
  gemini: ['login', '--no-browser'],
  chatgpt: ['login', '--device-auth'],
};
const destinations = {
  claude: ['https://claude.com/cai/oauth/authorize', 'https://claude.ai/oauth/authorize'],
  gemini: ['https://accounts.google.com/o/oauth2/auth', 'https://accounts.google.com/o/oauth2/v2/auth'],
  chatgpt: ['https://auth.openai.com/codex/device'],
};
const callbacks = {
  claude: [
    'https://platform.claude.com/oauth/code/callback',
    'https://console.anthropic.com/oauth/code/callback',
  ],
  gemini: ['https://antigravity.google/oauth-callback'],
};

export function promptFrom(provider, raw) {
  const text = stripVTControlCharacters(raw);
  for (const [link] of text.matchAll(/https:\/\/[^\s<>"']+(?=\s)/g)) {
    let url;
    try {
      url = new URL(link);
    } catch {
      continue;
    }
    if (
      url.username ||
      url.password ||
      url.hash ||
      !destinations[provider]?.includes(url.origin + url.pathname)
    )
      continue;
    if (provider === 'chatgpt') {
      const deviceCode = text.match(/^\s*([A-Z0-9]{3,6}-[A-Z0-9]{3,6})[ \t]*\r?\n/m)?.[1];
      if (deviceCode && !url.search) return { url: url.href, deviceCode };
      continue;
    }
    // Recent releases use a single opaque authorization request ID.
    // Accept only the fixed provider path and a complete CLI code prompt.
    if (provider === 'claude' && /^https:\/\/claude\.ai\/oauth\/authorize\?[A-Za-z0-9_-]{45}$/.test(link)) {
      if (/paste code here if prompted\s*>/i.test(text)) return { url: link };
      continue;
    }
    const params = url.searchParams;
    if (
      !['state', 'client_id', 'code_challenge', 'redirect_uri', 'response_type'].every(
        (k) => params.get(k) && params.getAll(k).length === 1,
      ) ||
      params.get('response_type') !== 'code' ||
      params.get('code_challenge_method') !== 'S256' ||
      !callbacks[provider].includes(params.get('redirect_uri'))
    )
      continue;
    if (/paste (?:the )?(?:authorization )?code/i.test(text)) return { url: url.href };
  }
}

function launch(provider) {
  return spawn(bins[provider], commands[provider], {
    cwd: join(data, 'work'),
    detached: true,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...baseEnv(), BROWSER: '/usr/bin/false', NO_COLOR: '1', TERM: 'dumb' },
  });
}
async function verify(provider) {
  const value = (await status(provider))[provider];
  if (provider === 'claude') return value.startsWith('Claude login saved.');
  if (provider === 'chatgpt') return value.startsWith('ChatGPT signed in.');
  return /% remaining|Limit reached|Low quota/i.test(value);
}

// One sign-in at a time across all profiles. A second tab cannot retrieve
// another tab's URL. Only fixed messages leave this module on errors.
export function providerLogin({
  start = launch,
  check = verify,
  connected = () => {},
  ttl = 10 * 60_000,
} = {}) {
  let active;
  function dispose(s) {
    clearTimeout(s.timer);
    s.raw = '';
    delete s.prompt;
    const child = s.child;
    delete s.child;
    if (child) {
      child.stdin.destroy();
      try {
        if (child.pid) process.kill(-child.pid, 'SIGKILL');
      } catch {}
    }
  }
  function finish(s, phase) {
    if (active !== s || s.done) return;
    s.done = true;
    s.phase = phase;
    dispose(s);
    s.timer = setTimeout(() => {
      if (active === s) active = undefined;
    }, 60000).unref();
  }
  function stop() {
    if (active) {
      dispose(active);
      active = undefined;
    }
  }
  function view(s) {
    return { id: s.id, phase: s.phase, expires: s.expires, ...s.prompt };
  }
  function begin(provider) {
    if (typeof provider !== 'string' || !Object.hasOwn(commands, provider))
      throw Error('Choose a supported provider.');
    if (active && !active.done) throw Error('A sign-in is already open. Finish or cancel it first.');
    stop();
    const s = (active = {
      id: randomUUID(),
      provider,
      phase: 'starting',
      raw: '',
      expires: Date.now() + ttl,
    });
    function timeout(delay) {
      clearTimeout(s.timer);
      s.timer = setTimeout(() => finish(s, 'expired'), Math.min(delay, s.expires - Date.now())).unref();
    }
    timeout(30000);
    try {
      const child = (s.child = start(provider));
      const fail = () => finish(s, 'failed');
      child.on('error', fail);
      child.stdin.on('error', fail);
      for (const stream of [child.stdout, child.stderr]) {
        stream.on('error', fail);
        stream.setEncoding('utf8');
        stream.on('data', (chunk) => {
          if (s.phase !== 'starting' || s !== active) return;
          s.raw += chunk;
          if (s.raw.length > 32768) return fail();
          const prompt = promptFrom(provider, s.raw);
          if (!prompt) return;
          s.raw = '';
          s.prompt = prompt;
          s.phase = prompt.deviceCode ? 'device' : 'code';
          timeout(ttl);
        });
      }
      child.once('close', async (code) => {
        if (s !== active || s.done) return;
        delete s.child;
        if (code !== 0 || !['device', 'verifying'].includes(s.phase)) return fail();
        delete s.prompt;
        s.phase = 'verifying';
        timeout(30000);
        try {
          if (!(await check(provider))) return finish(s, 'unverified');
          if (s !== active || s.done) return;
          connected(provider);
          finish(s, 'connected');
        } catch {
          finish(s, 'unverified');
        }
      });
    } catch {
      finish(s, 'failed');
    }
    return view(s);
  }
  function handle(body) {
    if (body?.op === 'start') return begin(body.provider);
    const s = active;
    if (!s || s.id !== body?.id) throw Error('Sign-in expired. Start again.');
    if (body.op === 'cancel') {
      stop();
      return { phase: 'cancelled' };
    }
    if (body.op === 'poll') return view(s);
    if (body.op !== 'submit' || s.phase !== 'code' || Date.now() >= s.expires)
      throw Error('This sign-in is not waiting for a code.');
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    if (!/^[a-zA-Z0-9_./%+#=~-]{6,2048}$/.test(code))
      throw Error('Paste just the complete code from the provider.');
    s.phase = 'verifying';
    clearTimeout(s.timer);
    s.timer = setTimeout(() => finish(s, 'expired'), Math.min(60000, s.expires - Date.now())).unref();
    delete s.prompt;
    try {
      s.child.stdin.end(code + '\n');
    } catch {
      finish(s, 'failed');
    }
    return view(s);
  }
  return { handle, stop };
}
