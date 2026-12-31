import { Reconnect, accountMessage, needsLogin } from './Reconnect';
import { Avatar } from './chat-ui';
import { people } from '../core.mjs';
import { RefreshCw } from 'lucide-react';
import React, { useState } from 'react';

type Model = {
  id: string;
  label: string;
  info?: string;
  efforts: string[];
  credits?: boolean;
};
export type Catalog = Record<string, Model[]>;
export type Choices = {
  models: Record<string, string>;
  effort: Record<string, string>;
};

export function ModelRow({
  id,
  name,
  list,
  selection,
  change,
}: {
  id: string;
  name: string;
  list: Model[];
  selection: Choices;
  change: (model: string, effort: string) => void;
}) {
  const value = selection.models[id] || '';
  const effort = selection.effort[id] || '';
  const current = list.find((x) => x.id === value);
  const [manual, setManual] = useState(false);
  const custom = manual || (!!value && !current);
  const levels = current?.efforts ?? (id === 'gemini' ? [] : ['low', 'medium', 'high', 'xhigh', 'max']);
  return (
    <>
      <div className="pair">
        <select
          aria-label={name + ' model'}
          value={custom ? 'custom' : value}
          onChange={(e) => {
            const next = e.target.value;
            setManual(next === 'custom');
            if (next !== 'custom') {
              const supported = list.find((x) => x.id === next)?.efforts;
              change(next, supported?.includes(effort) ? effort : '');
            }
          }}
        >
          <option value="">{effort ? 'Provider default' : 'Auto by task'}</option>
          {list.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
              {m.credits ? ' (usage credits)' : ''}
            </option>
          ))}
          <option value="custom">Custom model ID...</option>
        </select>
        {levels.length > 0 && (
          <select
            aria-label={name + ' effort'}
            value={effort}
            onChange={(e) => change(value, e.target.value)}
          >
            <option value="">Default effort</option>
            {levels.map((level) => (
              <option key={level} value={level}>
                {level}
              </option>
            ))}
          </select>
        )}
      </div>
      {custom && (
        <input
          className="customModel"
          aria-label={name + ' custom model ID'}
          value={value}
          placeholder="Enter model ID"
          onChange={(e) => change(e.target.value.trim(), effort)}
        />
      )}
      {current?.info && <small className={current.credits ? 'warning' : ''}>{current.info}</small>}
      {!list.length && <small>List unavailable. Auto falls back to the provider default.</small>}
    </>
  );
}

const clientNames: Record<string, string> = {
  chatgpt: 'Codex CLI',
  gemini: 'Antigravity CLI',
  claude: 'Claude Code',
};

const labels: Record<string, string> = people;
const providers = Object.keys(clientNames);
type Form = Record<string, any>;
export function ModelSettings({
  owner,
  form,
  V,
  settings,
  request,
  device,
}: {
  form: Form;
  V: React.Dispatch<React.SetStateAction<Form>>;
  settings: Form;
  request: (name: string, args: Form) => Promise<any>;
  owner: boolean;
  device: 'mac' | 'server';
}) {
  const [catalog, setCatalog] = useState<Catalog>({});
  const [health, setHealth] = useState<Record<string, string>>({});
  const [working, setWorking] = useState(false);
  const [loadingModels, setLoadingModels] = useState(false);
  const [error, setError] = useState('');
  async function loadModels(refresh = false) {
    setLoadingModels(true);
    setError('');
    try {
      setCatalog(await request('models', { device, refresh }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoadingModels(false);
    }
  }
  async function check() {
    setWorking(true);
    try {
      const data = await request('providerHealth', { device });
      setHealth(
        Object.fromEntries(
          providers.map((id) => [
            id,
            [data[id]?.status, data[id]?.notice].filter(Boolean).join(' ') || 'Unable to check account.',
          ]),
        ),
      );
    } catch (e) {
      setHealth(
        Object.fromEntries(providers.map((id) => [id, 'Unable to check account. ' + (e as Error).message])),
      );
    } finally {
      setWorking(false);
    }
  }
  React.useEffect(() => {
    void loadModels();
    void check();
  }, [device]);
  return (
    <>
      <p>
        Models and account status for{' '}
        {device === 'mac' ? 'the paired Mac (Plan and Build). Discuss runs on the server.' : 'the server.'}
      </p>
      {error && <p className="warning">{error}</p>}
      <div className="tabs">
        <button
          className={!form.temporary ? 'selected' : ''}
          onClick={() =>
            V({
              models: settings.models,
              effort: settings.effort,
              temporary: false,
            })
          }
        >
          Defaults for all chats
        </button>
        <button
          className={form.temporary ? 'selected' : ''}
          onClick={() => V((f) => ({ ...f, temporary: true }))}
        >
          Next message only
        </button>
      </div>
      <p>
        {form.temporary
          ? 'Applies to the next tagged message in this chat. A note will not use it.'
          : 'These choices apply to future messages in all chats.'}{' '}
        Selecting a model or effort turns off Auto for that participant.
      </p>
      <details>
        <summary>How Auto chooses a model</summary>
        <p>Auto favors lower cost for coding and routine replies, and stronger models for planning, review
          and research. It skips models marked as requiring usage credits. If no match is available,
          the provider chooses the model.</p>
      </details>
      {providers.map((id) => (
        <div className="model" key={id}>
          <div className="row">
            <Avatar id={id} />
            {labels[id]}
            <small>{clientNames[id]}</small>
          </div>
          {loadingModels && !catalog[id] ? (
            <p>Loading models...</p>
          ) : (
            <ModelRow
              id={id}
              name={labels[id]}
              list={catalog[id] || []}
              selection={form as Choices}
              change={(model, effort) =>
                V((f) => ({
                  ...f,
                  models: { ...f.models, [id]: model },
                  effort: { ...f.effort, [id]: effort },
                }))
              }
            />
          )}
          <p
            className={
              /low quota|limit reached|expired|failed|missing|unable|check |sign in/i.test(health[id])
                ? 'warning'
                : ''
            }
          >
            {accountMessage(health[id] || 'Checking account...', device === 'server')}
          </p>
          {owner && device === 'server' && needsLogin(health[id] || '') && (
            <Reconnect provider={id} refreshed={check} />
          )}
        </div>
      ))}

      <div className="pair modelChecks">
        <button className="secondary" disabled={loadingModels} onClick={() => loadModels(true)}>
          <RefreshCw />
          {loadingModels ? 'Loading...' : 'Refresh models'}
        </button>
        <button className="secondary" disabled={working} onClick={check}>
          {working ? 'Checking...' : 'Check sign-ins and Gemini quota'}
        </button>
      </div>
    </>
  );
}
