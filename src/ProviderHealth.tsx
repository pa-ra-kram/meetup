import { Reconnect, accountMessage, needsLogin } from './Reconnect';
import { lan } from './LanAccount';
import React, { useState } from 'react';

const clients = { chatgpt: 'Codex', gemini: 'Gemini', claude: 'Claude' };
const login: Record<string, string> = {
  chatgpt: 'codex login',
  claude: 'claude auth login',
  gemini: 'agy login',
};
type Report = Record<string, { status: string; last?: number; notice?: string }>;
export function ProviderHealth({
  check,
  recent,
  owner,
  device = 'Server',
}: {
  recent?: Record<string, { last?: number; notice?: string; connected?: number }>;
  owner?: boolean;
  device?: string;
  check: () => Promise<Report>;
}) {
  const [data, setData] = useState<Report>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [help, setHelp] = useState('');
  const remote = device === 'Server' && lan;
  async function refresh() {
    setBusy(true);
    setError('');
    try {
      setData(await check());
      window.dispatchEvent(new Event('meetup-accounts'));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section>
      <h3>{device==='Server'?'Assistant accounts':'Accounts on your Mac'}</h3>
      {Object.entries(clients).map(([id, label]) => {
        const entry = data?.[id];
        const history = recent?.[id] ?? entry;
        const change = !!(history?.last || recent?.[id]?.connected) &&
          !needsLogin(history?.notice || '') && !needsLogin(entry?.status || '');
        return (
          <div key={id} className="model">
            <div className="row">
              <strong>{label}</strong>
              <div className="grow" />
              {remote ? (
                owner && <Reconnect change={change} provider={id} refreshed={refresh} />
              ) : (
                <button onClick={() => setHelp(help === id ? '' : id)}>Sign-in help</button>
              )}
            </div>
            {entry && <p>{accountMessage(entry.status, remote)}</p>}
            {history?.notice && !(needsLogin(history.notice) && needsLogin(entry?.status || '')) &&
              <p className="warning">{history.notice}</p>}
            {history?.last && <small>Last reply on this host {new Date(history.last).toLocaleString()}</small>}
            {!remote && help === id && (
              <p>
                In Terminal on this Mac, run <code>{login[id]}</code> and complete authorization. Then check
                accounts again.
              </p>
            )}
          </div>
        );
      })}
      <p>Checking accounts sends no prompts. A saved login can still expire.</p>
      {remote && <small>To test Claude, send <code>@claude Test your login</code> in Discuss.
        This uses one request without chat history or project files.</small>}
      <button className="secondary" disabled={busy} onClick={refresh}>
        {busy ? 'Checking...' : 'Check accounts'}
      </button>
      {error && <p className="warning">{error}</p>}
    </section>
  );
}
