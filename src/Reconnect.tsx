import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ExternalLink } from 'lucide-react';
import { post } from './chat-ui';
import { lan } from './LanAccount';

const names: Record<string, string> = { chatgpt: 'ChatGPT', claude: 'Claude', gemini: 'Gemini' };
export function accountMessage(message: string, server: boolean) {
  if (!lan || !server) return message;
  return message
    .replace(/^Sign in with .+? in Terminal on the Meetup host\./, 'Sign-in required.')
    .replace('Login expired. Reconnect on the host.', 'Login expired.');
}
export { needsLogin } from '../account-health.mjs';
type Session = { id: string; phase: string; url?: string; deviceCode?: string; expires: number };
type Props = { provider: string; change?: boolean; resolved?: boolean; refreshed?: () => void; retry?: () => void };

export function Reconnect({ provider, refreshed, retry, resolved, change }: Props) {
  const [show, setShow] = useState(false);
  if (!lan || !Object.hasOwn(names, provider)) return null;
  return (
    <>
      {!resolved && (
        <button type="button" className="secondary reconnect" onClick={() => setShow(true)}
          aria-label={change ? 'Change ' + names[provider] + ' account' : undefined}>
          {change ? 'Change account' : 'Reconnect ' + names[provider]}
        </button>
      )}
      {show &&
        createPortal(
          <Login provider={provider} refreshed={refreshed} retry={retry} close={() => setShow(false)} />,
          document.body,
        )}
    </>
  );
}

// The authorization code only lives in this uncontrolled input and the
// one POST to the sign-in endpoint. No composer, draft or settings state.
function Login({ provider, refreshed, retry, close }: Props & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [flow, update] = useState<Session>();
  const [error, report] = useState('');
  const [pending, busy] = useState(false);
  const active = useRef('');
  const seq = useRef(0);
  const alive = useRef(true);
  const label = names[provider];
  const phase = flow?.phase;
  const ended = phase && ['connected', 'expired', 'failed', 'unverified'].includes(phase);
  function dismiss() {
    close();
    if (phase === 'connected') refreshed?.();
  }
  function cancel(id: string) {
    if (id) void post('provider-login', { op: 'cancel', id }).catch(() => {});
  }
  useEffect(() => {
    alive.current = true;
    const node = dialog.current!;
    node.showModal();
    const stop = () => {
      alive.current = false;
      if (input.current) input.current.value = '';
      cancel(active.current);
      active.current = '';
      node.close();
    };
    window.addEventListener('pagehide', stop);
    return () => {
      window.removeEventListener('pagehide', stop);
      stop();
    };
  }, []);
  useEffect(() => {
    const node = dialog.current;
    if (node?.open && document.activeElement === document.body) {
      (node.querySelector<HTMLElement>('a, button:not(:disabled)') || node).focus();
    }
  }, [phase, pending]);
  async function request(op: 'start' | 'poll' | 'submit') {
    const version = ++seq.current;
    if (op !== 'poll') busy(true);
    report('');
    try {
      const payload =
        op === 'start'
          ? { op, provider }
          : op === 'submit'
            ? { op, id: active.current, code: input.current?.value.trim() }
            : { op, id: active.current };
      if (op === 'submit' && input.current) input.current.value = '';
      const result: Session = await post('provider-login', payload);
      if (!alive.current) {
        if (op === 'start') cancel(result.id);
        return;
      }
      if (version !== seq.current) return;
      active.current = result.id;
      update(result);
    } catch (e) {
      if (alive.current && version === seq.current) {
        if ((e as Error).message.includes('Sign-in expired'))
          update({ phase: 'expired', id: '', expires: 0 });
        else report((e as Error).message);
      }
    } finally {
      if (alive.current && version === seq.current) busy(false);
    }
  }
  useEffect(() => {
    if (!flow || ended || pending || error) return;
    if (phase === 'code') {
      const timer = window.setTimeout(() => void request('poll'), 5000);
      return () => clearTimeout(timer);
    }
    const timer = window.setTimeout(() => void request('poll'), phase === 'starting' ? 500 : 1800);
    return () => clearTimeout(timer);
  }, [flow, pending, error]);

  return (
    <dialog
      ref={dialog}
      className="loginBox"
      aria-label={'Reconnect ' + label}
      onKeyDown={(e) => e.stopPropagation()}
      onCancel={dismiss}
    >
      <h2>Reconnect {label}</h2>
      <p className="loginHost">Server account shared by all profiles</p>
      {!flow && (
        <p>
          Sign in on this device to update the server's {label} account. This can replace the current sign-in.
        </p>
      )}
      <div role="status">
        {phase === 'starting' && 'Requesting a sign-in link...'}
        {phase === 'verifying' && 'Verifying the server account...'}
        {phase === 'connected' && 'The server confirmed your sign-in. Send a message to test it.'}
        {phase === 'expired' && 'Sign-in expired. Start again for a fresh link.'}
        {phase === 'failed' && 'Sign-in was cancelled or failed. Start again to get a new link.'}
        {phase === 'unverified' &&
          'The server could not verify the account. Check accounts before trying again.'}
      </div>
      {flow?.url && (
        <>
          <a
            className="loginLink"
            href={flow.url}
            target="_blank"
            rel="noopener noreferrer"
            referrerPolicy="no-referrer"
          >
            Sign in with {label} <ExternalLink />
          </a>
          <small>
            {new URL(flow.url).hostname} / Expires by{' '}
            {new Date(flow.expires).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </small>
          {flow.deviceCode ? (
            <>
              <p>
                Enter this one-time code on the ChatGPT sign-in page. Keep this window open while Meetup
                checks the result.
              </p>
              <strong className="deviceCode">{flow.deviceCode}</strong>
            </>
          ) : (
            <>
              <p>Return here and paste the complete code shown after approval. Keep it out of chat.</p>
              <label htmlFor="authorization">Authorization code</label>
              <input
                ref={input}
                id="authorization"
                type="password"
                autoComplete="off"
                maxLength={2048}
                autoCapitalize="none"
                spellCheck={false}
                placeholder="Paste code"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !pending) {
                    e.preventDefault();
                    void request('submit');
                  }
                }}
              />
              <small>Sent directly to the server's sign-in process. Meetup does not save this code.</small>
            </>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="loginActions">
        <button onClick={dismiss}>{ended ? 'Close' : 'Cancel'}</button>
        {(!flow || phase === 'expired' || phase === 'failed') && (
          <button disabled={pending} className="primary" onClick={() => request('start')}>
            {flow ? 'Start again' : 'Get sign-in link'}
          </button>
        )}
        {phase === 'code' && (
          <button disabled={pending} className="primary" onClick={() => request('submit')}>
            Verify and connect
          </button>
        )}
        {flow && !ended && phase !== 'code' && error && (
          <button className="primary" onClick={() => request('poll')}>
            Check again
          </button>
        )}
        {phase === 'connected' && retry && (
          <button
            className="primary"
            onClick={() => {
              dismiss();
              retry();
            }}
          >
            Retry in composer
          </button>
        )}
      </div>
    </dialog>
  );
}
