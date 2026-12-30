import React, { useState } from 'react';

const clients = { chatgpt: 'ChatGPT', claude: 'Claude', gemini: 'Gemini' };
const login: Record<string, string> = {
  chatgpt: 'codex login',
  claude: 'claude auth login',
  gemini: 'agy login',
};
type Report = Record<string, { status: string; last?: number; notice?: string }>;
export function ProviderHealth({ check,device='Server' }: { device?:string; check: () => Promise<Report> }) {
  const [data, setData] = useState<Report>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [help, setHelp] = useState('');
  return (
    <section>
      <h3>{device} providers and usage</h3>
      {Object.entries(clients).map(([id, label]) => {
        const entry = data?.[id];
        return (
          <div key={id} className="model">
            <div className="row">
              <strong>{label}</strong>
              <div className="grow" />
              <button onClick={() => setHelp(help === id ? '' : id)}>Reconnect</button>
            </div>
            {entry && <p>{entry.status}</p>}
            {entry?.last && (
              <small>
                Last reply on this host {new Date(entry.last).toLocaleString()}
                {entry.notice && ' / ' + entry.notice}
              </small>
            )}
            {help === id && (
              <p>
                In Terminal on the host, sign in as the service user. Run <code>{login[id]}</code> and
                complete authorization. Then check accounts again.
              </p>
            )}
          </div>
        );
      })}
      <p>Quota is unknown unless reported by the provider. Checking accounts sends no prompts.</p>
      <button
        className="secondary"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError('');
          try {
            setData(await check());
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? 'Checking...' : 'Check accounts'}
      </button>
      {error && <p className="warning">{error}</p>}
    </section>
  );
}
