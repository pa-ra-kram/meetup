import { visualReply } from './visual-reply.mjs';
import { eventNotice, geminiStatus, claudeAuthIssue, claudeStatus } from './account-health.mjs';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';

export const data = process.env.MEETUP_HOME || join(homedir(), 'Library/Application Support/Meetup');
export const bins = {
  chatgpt: process.env.MEETUP_CODEX || 'codex',
  claude: process.env.MEETUP_CLAUDE || 'claude',
  gemini: process.env.MEETUP_AGY || (existsSync(join(data, 'bin/agy')) ? join(data, 'bin/agy') : 'agy'),
};
export function baseEnv() {
  return Object.fromEntries(
    ['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'TMPDIR', 'LC_ALL', 'TERM']
      .filter((k) => process.env[k])
      .map((k) => [k, process.env[k]]),
  );
}
function failure(id, details) {
  if (id === 'gemini' && /permission|auto-denied|dangerously-skip-permissions/i.test(details))
    return 'Gemini was denied a tool. Use file tools or attach the relevant source. Shell commands remain disabled.';
  if (/eligibility|verify your account/i.test(details))
    return 'Google needs verification. Run the Antigravity CLI usage command in Terminal on the Meetup host.';
  if (/quota|rate.?limit|usage.?limit|429/i.test(details)) return 'Provider usage limit reached. Try later.';
  if (/503|502|504|overloaded|service unavailable|socket hang up|ECONNRESET|ETIMEDOUT/i.test(details))
    return 'Provider temporarily unavailable. Retry later.';
  if (/auth|sign[ -]in|log in|login|401|not signed|logged out|not logged in/i.test(details))
    return (
      'Sign in with ' +
      {
        claude: 'claude auth login',
        gemini: 'the Antigravity CLI login command',
        chatgpt: 'codex login',
      }[id] +
      ' in Terminal on the Meetup host.'
    );
  return (
    details.replace(/https?:\/\/\S+|[A-Za-z0-9_=-]{32,}/g, '[redacted]').slice(-350) ||
    'No reply. Check CLI sign-in and model settings.'
  );
}
export function decode(id, e) {
  if (id === 'chatgpt') {
    if (e.type === 'item.completed' && e.item?.type === 'agent_message' && e.item.phase !== 'commentary')
      return { text: e.item.text };
    if (e.type === 'turn.completed') return { usage: e.usage };
    if (e.type === 'turn.failed' || e.type === 'error') return { error: e.error?.message || e.message };
  } else if (id === 'claude') {
    if (e.type === 'stream_event' && e.event?.delta?.type === 'text_delta')
      return { delta: e.event.delta.text };
    if (e.type === 'result')
      return e.is_error ? { error: e.result || e.subtype } : { text: e.result, usage: e.usage };
  } else {
    if (e.event === 'step_update') return { delta: e.step_update?.text_delta };
    if (e.event === 'result' && typeof e.result === 'object')
      return e.result.status === 'ERROR'
        ? { error: e.result.error || 'Provider failed' }
        : { text: e.result.response, usage: e.result.usage };
    if (e.event === 'error' || e.type === 'error') return { error: JSON.stringify(e.error || e.message) };
    if (e.event === 'result' || e.type === 'result')
      return { text: e.response || e.result || e.content, usage: e.usage };
    if (e.event === 'message' && e.role === 'assistant') return { delta: e.content };
    if (e.event === 'text_delta') return { delta: e.text || e.delta };
    if (e.event === 'assistant' && typeof e.message?.content === 'string') return { text: e.message.content };
  }
  return {};
}
export function selectedModel(id, settings) {
  return settings.models[id]?.trim() || (id === 'gemini' ? 'gemini-4-neon-medium' : '');
}
export async function run(id, prompt, settings, images, signal, update, runtime = {}) {
  const { persistent, resume, mode = 'discuss', delegation, activity } = runtime;
  const native = mode !== 'discuss',
    build = mode === 'build';
  const folder =
    runtime.dir || (persistent ? join(data, 'work', persistent) : mkdtempSync(join(data, 'work/session-')));
  mkdirSync(folder, { recursive: true });
  const imageDir = images.length ? mkdtempSync(join(folder, '.images-')) : folder;
  try {
    const paths = images.map(({ mime, image }, i) => {
      const f = join(imageDir, i + '.' + mime.split('/')[1]);
      writeFileSync(f, Buffer.from(image, 'base64'));
      return f;
    });
    let input = prompt;
    let args;
    if (id === 'chatgpt') {
      args = [
        'exec',
        '--ignore-user-config',
        ...(resume ? [] : ['--no-read-memories', delegation ? '--subagents' : '--no-subagents']),
        '--skip-git-repo-check',
        ...(persistent ? [] : ['--ephemeral']),
        '--sandbox',
        build ? 'workspace-write' : 'read-only',
        ...(native ? [] : ['--disable', 'shell_tool', '--disable', 'unified_exec']),
        '--disable',
        'apps',
        '--web-search',
        'disabled',
        '--json',
        ...paths.flatMap((p) => ['-i', p]),
      ];
    } else if (id === 'claude') {
      args = [
        '-p',
        '--restricted',
        '--tools',
        native
          ? [
              'Read',
              'Glob',
              'Grep',
              ...(build ? ['Edit', 'Write'] : []),
              ...(delegation ? ['Agent'] : []),
            ].join(',')
          : '',
        ...(native ? ['--permission-mode', build ? 'acceptEdits' : 'plan'] : []),
        '--strict-mcp-config',
        '--disable-slash-commands',
        ...(persistent ? [] : ['--no-session-persistence']),
        '--output-format',
        'stream-json',
        '--verbose',
        '--include-partial-messages',
      ];
      if (images.length) {
        args.push('--input-format', 'stream-json');
        input = JSON.stringify({
          type: 'user',
          message: {
            role: 'user',
            content: [
              ...images.map((i) => ({
                type: 'image',
                source: { type: 'base64', media_type: i.mime, data: i.image },
              })),
              { type: 'text', text: prompt },
            ],
          },
        });
      }
    } else {
      args = [
        '--input-format',
        'stream-json',
        '--output-format',
        'stream-json',
        '--mode',
        build ? 'accept-edits' : 'plan',
        '--sandbox',
        '--disable-slash-commands',
        '--settings',
        JSON.stringify({
          permissions: {
            deny: build
              ? ['run_command']
              : ['run_command', 'write_to_file', 'replace_file_content', 'multi_replace_file_content'],
          },
        }),
      ];
      input = JSON.stringify({
        event: 'user',
        message: {
          content:
            prompt +
            (paths.length
              ? '\nException: use read_file only to view these attached images: ' + paths.join(', ')
              : ''),
        },
      });
    }
    const model = selectedModel(id, settings);
    if (model) args.push('--model', model);
    if (settings.effort?.[id]) args.push('--effort', settings.effort[id]);
    if (resume) {
      if (id === 'chatgpt') args.push('resume', resume);
      else args.push(id === 'claude' ? '--resume' : '--conversation', resume);
    }
    if (id === 'chatgpt') args.push('-');
    const started = Date.now();
    const generate = runtime.imageRequest && !native && !resume && !persistent && id !== 'claude';
    let conversation;
    if (generate) activity?.('Generating image');
    const p = spawn(bins[id], args, { cwd: folder, env: baseEnv(), detached: true });
    const kill = () => {
      if (p.pid)
        try {
          process.kill(-p.pid, 'SIGKILL');
        } catch {}
    };
    const timer = setTimeout(kill, native || generate ? 900000 : 300000);
    signal.addEventListener('abort', kill, { once: true });
    if (signal.aborted) kill();
    let session, quota;
    let answer = '',
      terminalFailure = false, error = '',
      details = '',
      usage;
    try {
      const exit = new Promise((res, rej) => {
        p.once('error', rej);
        p.once('close', res);
      });
      p.stdin.on('error', () => {});
      p.stderr.on('data', (buf) => {
        details = (details + buf).slice(-1500);
      });
      const reader = createInterface({ input: p.stdout });
      reader.on('line', (line) => {
        try {
          const raw = JSON.parse(line);
          const key =
            id === 'chatgpt'
              ? raw.thread_id
              : id === 'claude'
                ? raw.session_id
                : raw.result?.conversation_id || raw.conversation_id;
          if (generate && typeof key === 'string' && !conversation) conversation = key;
          if (persistent && typeof key === 'string' && /^[a-zA-Z0-9_-]{8,128}$/.test(key)) session = key;
          if (activity) for (const line of toolActivity(raw, folder)) activity(line);
          quota = eventNotice(id, raw) || quota;
          const event = decode(id, raw);
          if (event.error) error = String(event.error);
        if (raw.type === 'turn.failed' || (id==='claude' && raw.type==='result' && raw.is_error) ||
          (id==='gemini' && raw.event==='result' && raw.result?.status==='ERROR')) terminalFailure=true;
          if (event.usage) usage = event.usage;
          const s = event.delta ? answer + event.delta : event.text;
          if (typeof s === 'string' && s && s !== answer) {
            answer = s;
            update(s);
          }
        } catch {}
      });
      p.stdin.end(input + '\n');
      const code = await exit;
      if (signal.aborted) throw Error('Stopped');
      const visual = generate && code === 0 ? visualReply(id, conversation, started) : undefined;
      if (visual && !answer.trim()) answer = 'Generated image';
      if (terminalFailure || code !== 0 || !answer.trim()) {
        const denied =
          id === 'gemini' &&
          native &&
          /command.{0,90}(?:permission|denied)|permission.{0,90}command|run_command.{0,90}blocked/i.test(
            error + ' ' + details,
          );
        if (denied) {
          const warning = 'Gemini tried a blocked command. No command permission was granted.';
          activity?.(warning);
          // Never repeat an edit. Keep partial files for human review.
          const modified = runtime.hasChanges?.();
          if (modified && build)
            return {
              text: answer.trim() || 'Work stopped after a tool denial.',
              warning: warning + ' Inspect the incomplete proposal before using it.',
              usage,
            };
          if (!runtime.recovery && runtime.dir && runtime.hasChanges && !modified) {
            clearTimeout(timer);
            signal.removeEventListener('abort', kill);
            activity?.('Retrying once using only file tools');
            update('');
            const result = await run(
              id,
              prompt +
                '\nA shell command was denied. Retry using only read_file and supported file tools in the current workspace. Do not call run_command. If unable to proceed, explain the missing input in plain text.',
              settings,
              images,
              signal,
              update,
              { ...runtime, recovery: true },
            );
            return { ...result, warning: result.warning || warning + ' Retried with file tools.' };
          }
        }
        const issue = id === 'claude' && claudeAuthIssue(error + '\n' + details);
        throw Error(issue || failure(id, error || details));
      }
      return { text: answer, usage, session, quota, ...(visual ? { visual } : {}) };
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', kill);
    }
  } finally {
    if (images.length) rmSync(imageDir, { recursive: true, force: true });
    if (!runtime.dir && !persistent) rmSync(folder, { recursive: true, force: true });
  }
}

export async function status(only) {
  const { promisify } = await import('node:util');
  const { execFile } = await import('node:child_process');
  const groups = await Promise.all(
    Object.entries(bins).filter(([id]) => !only || id === only).map(async ([id, bin]) => {
      const args = { chatgpt: ['login', 'status'], claude: ['auth', 'status', '--json'], gemini: ['usage', '--json'] }[
        id
      ];
      try {
        const { stdout, stderr } = await promisify(execFile)(bin, args, {
          cwd: join(data, 'work'),
          env: baseEnv(),
          timeout: 20000,
        });
        if (id === 'chatgpt')
          return [
            id,
            /using ChatGPT/i.test(stdout + stderr) ? 'ChatGPT signed in. Remaining quota unknown.' : 'Check ChatGPT sign-in',
          ];
        const info = JSON.parse(stdout);
        if (id === 'claude') return [id, claudeStatus(info)];
        return [id, geminiStatus(info.response)];
      } catch (e) {
        if (e.code === 'ENOENT') return [id, 'CLI missing on the host.'];
        const details = String(e.stderr || '') + String(e.stdout || '');
        if (id === 'claude') {
          const issue = claudeAuthIssue(String(e.stderr || ''));
          if (issue) return [id, issue];
          // The CLI exits 1 with valid JSON when the account is signed out.
          try {
            const info = JSON.parse(e.stdout);
            if (info.loggedIn === false) return [id, claudeStatus(info)];
          } catch {}
          return [id, claudeAuthIssue(details) || 'Could not check the Claude account. Try again.'];
        }
        if (/quota|rate.?limit|usage.?limit|429/i.test(details))
          return [id, 'Provider usage limit reached. Try later.'];
        if (/503|502|504|overloaded|service unavailable|ECONNRESET|ETIMEDOUT/i.test(details))
          return [id, 'Provider temporarily unavailable. Retry later.'];
        if (/expired|revoked/i.test(details)) return [id, 'Login expired. Reconnect on the host.'];
        if (/auth|sign[ -]in|log in|login|401|not signed|logged out|not logged in/i.test(details)) return [id, failure(id, 'login')];
        return [id, 'Unable to confirm sign-in. Check the CLI on the host.'];
      }
    }),
  );
  return Object.fromEntries(groups);
}

export function toolActivity(raw, folder) {
  const events = [];
  const item = raw.item;
  function add(...parts) {
    const text = parts
      .filter((s) => typeof s === 'string' && s)
      .join(' ')
      .replaceAll(folder + '/', '')
      .replace(/\s+/g, ' ')
      .slice(0, 280);
    if (text) events.push(text);
  }
  if (item?.type === 'command_execution') add('Command', item.status, item.command);
  if (item?.type === 'file_change')
    for (const change of item.changes || []) add('Edit', item.status, change.path);
  if (['collab_tool_call', 'mcp_tool_call'].includes(item?.type)) add(item.type, item.tool, item.status);
  if (raw.type === 'assistant' && Array.isArray(raw.message?.content))
    for (const t of raw.message.content) {
      if (t.type === 'tool_use')
        add(t.name, t.input?.file_path || t.input?.path || t.input?.pattern || t.input?.description);
    }
  const step = raw.step_update;
  if (step?.tool_name)
    add(
      step.tool_name,
      step.tool_input?.path || step.tool_input?.file_path || step.tool_input?.target_file,
      step.status,
    );
  return events;
}
