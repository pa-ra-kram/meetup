import React from 'react';
import { Plug, Unplug } from 'lucide-react';
import { GoogleDocs, type GoogleStatus } from './GoogleDocs';
import { MacStatus, type Companion } from './Mac';
import { ProviderHealth } from './ProviderHealth';
import { IconButton } from './chat-ui';

type Obj = Record<string, any>;
type Props = {
  state: {
    google?: GoogleStatus;
    companion?: Companion;
    rehearsal?: boolean;
    connections: Obj[];
    accounts?: Obj;
    macAccounts?: Obj;
  };
  owner: boolean;
  working: boolean;
  macProject: boolean;
  room: string;
  form: Obj;
  setForm: (form: Obj) => void;
  field: (key: string, title: string, rows?: number, placeholder?: string, type?: string) => React.ReactNode;
  editField: (key: string, value: string) => void;
  act: (operation: () => Promise<void>) => Promise<void>;
  api: (name: string, payload?: Obj) => Promise<any>;
  toast: (message: string) => void;
};
export function Connections({
  state,
  owner,
  working,
  macProject,
  room,
  form,
  setForm,
  field,
  editField,
  act,
  api,
  toast,
}: Props) {
  const { companion: mac, connections } = state;
  return (
    <>
      {!state.rehearsal && (
        <ProviderHealth recent={state.accounts} owner={owner} check={() => api('providerHealth')} />
      )}
      {!state.rehearsal && macProject && (
        <ProviderHealth
          recent={state.macAccounts}
          device="Mac"
          check={() => api('providerHealth', { device: 'mac', room })}
        />
      )}
      {mac && (
        <MacStatus
          mac={mac}
          working={working}
          unpair={() =>
            act(async () => {
              await api('revokeMac', { confirm: true });
            })
          }
        />
      )}
      {state.google && <details className="projectExtras"><summary>Google Docs{state.google.connected && " (connected)"}</summary>
        <GoogleDocs
          status={state.google}
          working={working}
          connect={() =>
            act(async () => {
              const result = await api('connectGoogle');
              editField('pendingId','');editField('urlToOpen', result.url);
            })
          }
        />
      </details>}
      <h3>Connected apps</h3>
      {!connections.length && <p>No apps connected yet.</p>}
      {connections.map((c) => (
        <div className="row" key={c.id}>
          <Plug />
          {c.name}{' '}
          <small>
            {c.source && c.source + ' - '}
            {c.count} tools
          </small>
          <div className="grow" />
          {c.notice && <small className="warning">{c.notice}</small>}
          {!c.google && (
            <button
              type="button"
              disabled={working}
              onClick={() =>
                act(async () => {
                  if (
                    !window.confirm(
                      'Reconnect ' +
                        c.name +
                        '? This contacts its server or starts its configured command on the host.',
                    )
                  )
                    return;
                  const result = await api('reconnect', { id: c.id, confirm: true });
                  editField('pendingId',c.id);
                  editField('urlToOpen', result.url || '');
                  if (!result.url) toast('Reconnected');
                })
              }
            >
              Reconnect
            </button>
          )}
          <IconButton
            title="Disconnect"
            click={() =>
              act(async () => {
                await api('disconnect', { id: c.id });
              })
            }
          >
            <Unplug />
          </IconButton>
        </div>
      ))}
      {form.urlToOpen && (!form.pendingId || connections.some(c=>c.id===form.pendingId && c.notice==='Sign-in pending')) &&
        !(state.google?.connected && form.urlToOpen.startsWith('https://accounts.google.com/')) && (
          <a href={form.urlToOpen} target="_blank" rel="noreferrer">
            Complete sign-in in a new tab
          </a>
        )}
      <details className="projectExtras"><summary>Add a connection</summary>
      <p>
        Add a trusted MCP server. On a server installation the endpoint must also be approved on the host.
        Select it inside a project to expose its tools. Settings and tokens are stored unencrypted on the
        Meetup host.
      </p>
      {owner && location.protocol !== 'https:' && (
        <>
          <h3>Link existing servers</h3>
          <p>
            Scan Codex and user settings from Claude Code and Claude Desktop. Scanning does not start servers.
            Linked settings stay at the source. You may need to sign in again.
          </p>
          <button
            disabled={working}
            onClick={() =>
              act(async () => {
                setForm(await api('scanMcp'));
              })
            }
          >
            {form.groups ? 'Scan again' : 'Scan Codex and Claude'}
          </button>
          {!form.selected &&
            form.groups?.map((group: Obj) => (
              <section className="mcp-source" key={group.source}>
                <strong>{group.source}</strong>
                {group.error ? (
                  <p>{group.error}</p>
                ) : (
                  !group.servers.length && <p>No enabled servers found.</p>
                )}
                {group.servers.map((item: Obj) => (
                  <div key={item.name}>
                    <span>
                      {item.name}
                      <small>{item.error || item.target}</small>
                    </span>
                    {!item.error && (
                      <button
                        disabled={working}
                        onClick={() =>
                          setForm({
                            groups: form.groups,
                            selected: item,
                            name: item.name.replace(/[^a-z0-9_-]/gi, '-').slice(0, 33),
                          })
                        }
                      >
                        Review
                      </button>
                    )}
                  </div>
                ))}
              </section>
            ))}
          {form.selected && (
            <>
              <button disabled={working} onClick={() => setForm({ groups: form.groups })}>
                Back to servers
              </button>
              <strong>
                {form.selected.source} / {form.selected.name}
              </strong>
              <p>
                {form.selected.target}.{' '}
                {form.selected.local
                  ? 'Connecting runs the configured command as your Mac user. Check the executable and arguments in the source first.'
                  : 'Connecting contacts this endpoint with its configured headers.'}{' '}
                Only connect trusted servers. Select projects separately after connecting.
              </p>
              {field('name', 'Unique name in Meetup')}
              <button
                className="primary"
                disabled={working || !form.name}
                onClick={() =>
                  act(async () => {
                    const item = form.selected;
                    const res = await api('importMcp', {
                      name: form.name,
                      source: item.source,
                      server: item.name,
                      revision: item.revision,
                      confirm: true,
                    });
                    setForm({ groups: form.groups, pendingId:res.pendingId, urlToOpen: res.url });
                    if (!res.url) toast('Connected. Enable this server in Project settings.');
                  })
                }
              >
                {form.selected.local ? 'Run and connect' : 'Connect server'}
              </button>
            </>
          )}
        </>
      )}
      <h3>Add a server</h3>
      <div className="tabs">
        {(location.protocol === 'https:'
          ? ['Notion', 'GitHub', 'HTTP']
          : ['Notion', 'GitHub', 'HTTP', 'Local']
        ).map((k) => (
          <button
            key={k}
            onClick={() =>
              setForm({
                kind: k,
                name: ['Notion', 'GitHub'].includes(k) ? k.toLowerCase() : '',
                url:
                  k === 'Notion'
                    ? 'https://mcp.notion.com/mcp'
                    : k === 'GitHub'
                      ? 'https://api.githubcopilot.com/mcp/'
                      : '',
                args: '[]',
              })
            }
            className={form.kind === k ? 'selected' : ''}
          >
            {k}
          </button>
        ))}
      </div>
      {form.kind && (
        <>
          {field('name', 'Server name')}
          {form.kind === 'Local' ? (
            <>
              <p>
                This command will run as your Mac user when you connect or approve a tool. Only add trusted
                executables.
              </p>
              {field('command', 'Executable path')}
              {field('args', 'Arguments (JSON array)', 2)}
            </>
          ) : (
            <>
              {field('url', 'MCP endpoint')}
              {field(
                'token',
                'Bearer token',
                0,
                form.kind === 'GitHub'
                  ? 'Personal access token with minimal permissions'
                  : 'Leave blank for OAuth',
                'password',
              )}
            </>
          )}
          <button
            className="primary"
            disabled={working}
            onClick={() =>
              act(async () => {
                const res = await api('connect', {
                  config: { ...form, args: JSON.parse(form.args) },
                });
                if (res.url) setForm({ pendingId:res.pendingId, urlToOpen: res.url });
                else {
                  setForm({});
                  toast('Connected');
                }
              })
            }
          >
            {working ? 'Connecting...' : 'Connect'}
          </button>
        </>
      )}
      </details>
    </>
  );
}
