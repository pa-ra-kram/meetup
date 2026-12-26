import React, { useRef, useState, useEffect, useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import Markdown from 'react-markdown';
import gfm from 'remark-gfm';
import {
  Plus,
  Paperclip,
  Square,
  ArrowUp,
  PanelLeft,
  MessageSquare,
  Settings2,
  Folder,
  FolderPlus,
  Search,
  MoreHorizontal,
  Copy,
  Reply,
  Check,
  X,
  Bookmark,
  ChevronRight,
  ChevronDown,
  Archive,
  AtSign,
  TextSearch,
  UsersRound,
  Brain,
  Plug,
  FileText,
  Pencil,
  RefreshCw,
  ShieldCheck,
  Ellipsis,
  Download,
  Lock,
  Layers3,
  BookOpen,
  Unplug,
  SquarePen,
} from 'lucide-react';
import { people, recipients } from '../core.mjs';
import { ModelRow, type Catalog, type Choices } from './Models';
import './style.css';
type Obj = Record<string, any>;
type Room = {
  id: string;
  title: string;
  rules: string;
  project: string;
  archived?: boolean;
  busy?: boolean;
  messages: Obj[];
  count?: number;
};
type State = { settings: Obj; projects: Obj[]; rooms: Room[]; connections: Obj[] };
const labels: Record<string, string> = people;
const clientNames: Record<string, string> = {
  chatgpt: 'Codex CLI',
  gemini: 'Antigravity CLI',
  claude: 'Claude Code',
};
const providers = ['chatgpt', 'gemini', 'claude'];
const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
async function api(action: string, payload: Obj = {}) {
  const res = await fetch('/api/' + action, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Meetup': '1' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) throw Error(data.error);
  return data;
}
function Avatar({ id, name }: { id: string; name?: string }) {
  return (
    <span className={'avatar ' + id} aria-hidden="true">
      {id === 'gemini' ? (
        <svg viewBox="0 0 32 32">
          <defs>
            <linearGradient id="g" x2=".75" y2="1">
              <stop stopColor="#e34057" />
              <stop offset=".34" stopColor="#5579f3" />
              <stop offset=".75" stopColor="#3972f7" />
              <stop offset="1" stopColor="#68cee3" />
            </linearGradient>
          </defs>
          <path fill="url(#g)" d="M16 0Q18 14 32 16Q18 18 16 32Q14 18 0 16Q14 14 16 0Z" />
        </svg>
      ) : id === 'claude' ? (
        <svg viewBox="0 0 32 32">
          {Array.from({ length: 13 }, (_, i) => (
            <path
              key={i}
              fill="#d6683c"
              transform={'rotate(' + (i * 360) / 13 + ' 16 16)'}
              d={'M14 17 L15 ' + (i % 3 === 0 ? 3 : 1) + ' L17 1 L18 17Z'}
            />
          ))}
        </svg>
      ) : id === 'chatgpt' ? (
        <svg viewBox="0 0 32 32">
          {Array.from({ length: 6 }, (_, i) => (
            <path
              key={i}
              fill="none"
              stroke="currentColor"
              strokeWidth="2.1"
              strokeLinejoin="round"
              transform={'rotate(' + i * 60 + ' 16 16)'}
              d="M11.5 18.6V9.7a6.5 6.5 0 0 1 12.4-2.9L25 9.1 M11.5 13.4l8-4.6"
            />
          ))}
        </svg>
      ) : id === 'tool' ? (
        <Plug />
      ) : (
        name?.[0]?.toUpperCase() || 'N'
      )}
    </span>
  );
}
const IconButton = ({
  title,
  children,
  click,
  disabled = false,
}: {
  title: string;
  children: React.ReactNode;
  click: () => void;
  disabled?: boolean;
}) => (
  <button className="icon" title={title} aria-label={title} disabled={disabled} onClick={click}>
    {children}
  </button>
);
function Markup({ text }: { text: string }) {
  return (
    <Markdown
      remarkPlugins={[gfm]}
      components={{
        a: ({ href, children }) =>
          /^https?:\/\//.test(href || '') ? (
            <a href={href} target="_blank" rel="noreferrer">
              {children}
            </a>
          ) : (
            <span>{children}</span>
          ),
        img: ({ alt }) => <em>{alt || 'Image'}</em>,
      }}
    >
      {text}
    </Markdown>
  );
}
const extraction =
  'Prepare a profile of me from your available memories, instructions and conversation history. Include my background, experience, projects, preferences, corrections and working practices. Separate confirmed facts from assumptions, flag stale or conflicting information, omit secrets and sensitive client information, and never fill in missing facts.';
function readAttachment(file: File): Promise<Obj> {
  if (file.size > 4000000) throw Error('Each attachment must be below 4 MB.');
  const info = { name: file.name, mime: file.type };
  if (file.type.startsWith('image/') || file.type === 'application/pdf')
    return new Promise((ok, fail) => {
      const reader = new FileReader();
      reader.onerror = fail;
      reader.onload = () =>
        ok({
          ...info,
          [file.type.startsWith('image/') ? 'image' : 'text']: String(reader.result).split(',')[1],
        });
      reader.readAsDataURL(file);
    });
  return file.text().then((text) => ({ ...info, text }));
}
function App() {
  const [catalog, setCatalog] = useState<Catalog>({});
  const [loadingModels, setLoadingModels] = useState(false);
  const [once, setOnce] = useState<Choices>();
  async function loadModels(refresh = false) {
    setLoadingModels(true);
    try {
      setCatalog(await api('models', { refresh }));
    } catch (e) {
      fail(e as Error);
    } finally {
      setLoadingModels(false);
    }
  }
  const [state, S] = useState<State>(),
    [room, R] = useState<Room>(),
    [active, A] = useState(localStorage.meetupChat || ''),
    [collapsed, C] = useState(innerWidth < 780),
    [query, Q] = useState(''),
    [matches, M] = useState<string[]>([]),
    [archive, AR] = useState(false),
    [expanded, E] = useState<string[]>([]);
  const [note, N] = useState(false),
    [health, J] = useState<Obj>({});
  const [draft, D] = useState(''),
    [files, F] = useState<Obj[]>([]),
    [quote, U] = useState<Obj>(),
    [edit, B] = useState(''),
    [mode, O] = useState('parallel'),
    [blind, H] = useState(false),
    [sending, Y] = useState(false),
    [showTags, T] = useState(false);
  const [modal, L] = useState(''),
    [form, V] = useState<Obj>({}),
    [error, Z] = useState(''),
    [tip, P] = useState(''),
    [working, W] = useState(false),
    [connected, K] = useState(true),
    [source, I] = useState('chatgpt');
  const input = useRef<HTMLTextAreaElement>(null),
    scroll = useRef<HTMLDivElement>(null),
    follow = useRef(true),
    upload = useRef<HTMLInputElement>(null),
    timer = useRef(0),
    epoch = useRef(0);
  const toast = (s: string) => {
    P(s);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => P(''), 2700);
  };
  const fail = (e: Error) => Z(e.message || 'Cannot reach Meetup.');
  async function refresh() {
    const stamp = ++epoch.current;
    const s: State = await api('state');
    if (epoch.current !== stamp) return;
    S(s);
    const id =
      s.rooms.find((r) => r.id === active)?.id || s.rooms.find((r) => !r.archived)?.id || s.rooms[0].id;
    if (id !== active) {
      A(id);
      return;
    }
    const r = await api('chat', { room: id });
    if (epoch.current === stamp) R(r);
  }
  useEffect(() => {
    refresh().catch(fail);
    const stream = new EventSource('/events');
    stream.onopen = () => {
      K(true);
      refresh().catch(fail);
    };
    stream.onerror = () => K(false);
    stream.onmessage = () => refresh().catch(fail);
    return () => {
      epoch.current++;
      stream.close();
    };
  }, [active]);
  useEffect(() => {
    let alive = true;
    if (query.trim())
      api('search', { q: query.trim() })
        .then((ids) => {
          if (alive) M(ids);
        })
        .catch(fail);
    return () => {
      alive = false;
    };
  }, [query, state?.rooms.length]);
  useEffect(() => {
    const onkey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        L('');
        Z('');
        T(false);
      }
      if (e.metaKey && e.key === 'k') {
        e.preventDefault();
        C(false);
        setTimeout(() => document.getElementById('search')?.focus(), 40);
      }
    };
    window.addEventListener('keydown', onkey);
    return () => window.removeEventListener('keydown', onkey);
  }, []);
  useLayoutEffect(() => {
    const el = scroll.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [room]);
  useLayoutEffect(() => {
    const el = input.current;
    if (el) {
      el.style.height = '0px';
      el.style.height = Math.min(180, Math.max(48, el.scrollHeight)) + 'px';
    }
  }, [draft, room?.id]);
  const close = () => {
    L('');
    Z('');
  };
  function open(type: string, f: Obj = {}) {
    V(structuredClone(f));
    Z('');
    L(type);
  }
  function reset() {
    setOnce(undefined);
    N(false);
    D('');
    F([]);
    U(undefined);
    B('');
    T(false);
    H(false);
  }
  const drafts = useRef<Record<string, Obj>>({});
  function select(id: string) {
    if (sending) return;
    if (id !== active) {
      drafts.current[active] = { draft, files, quote, edit, mode, blind, note, once };
      const old = drafts.current[id];
      reset();
      if (old) {
        D(old.draft);
        F(old.files);
        U(old.quote);
        B(old.edit);
        O(old.mode);
        H(old.blind);
        N(old.note);
        setOnce(old.once);
      }
      A(id);
      localStorage.meetupChat = id;
      follow.current = true;
    }
    if (innerWidth < 780) C(true);
    close();
  }
  const act = async (fn: () => Promise<void>) => {
    if (working) return;
    W(true);
    Z('');
    try {
      await fn();
      await refresh();
    } catch (e) {
      fail(e as Error);
    } finally {
      W(false);
    }
  };
  function create(project = '') {
    if (sending) return;
    act(async () => {
      const x = await api('new', { project });
      select(x.id);
      AR(false);
      Q('');
      if (project) E([...expanded, project]);
    });
  }
  if (!state || !room || active !== room.id)
    return <div className="loader">{error || 'Opening Meetup...'}</div>;
  const { settings, projects, rooms, connections } = state;
  const cur = room,
    project = projects.find((p) => p.id === cur.project);
  const targets = note ? [] : (recipients(draft) as string[]);
  const author = (by: string) => labels[by] || (by === 'tool' ? 'Tool result' : settings.name || 'You');
  const tag = (id: string) => {
    N(false);
    let s = draft.replace(/(^|\s)@$/, '$1');
    if (id === 'all') {
      s = s.replace(/@(claude|gemini|codex|chatgpt|all)\b\s*/gi, '');
      if (targets.length !== 3) s = '@all ' + s;
    } else if (targets.includes(id)) {
      if (targets.length === 3)
        s =
          targets
            .filter((k) => k !== id)
            .map((k) => '@' + k + ' ')
            .join('') + s.replace(/@(claude|gemini|codex|chatgpt|all)\b\s*/gi, '');
      else s = s.replace(new RegExp('@' + (id === 'chatgpt' ? '(chatgpt|codex)' : id) + '\\b\\s*', 'ig'), '');
    } else s = (s.trim() ? s.trim() + ' ' : '') + '@' + id + ' ';
    D(s);
    T(false);
    input.current?.focus();
  };
  const payload = { room: active, text: draft, files, mode, note, blind, quote: quote?.id, edit, once };
  async function send(extra?: Obj) {
    if (cur.busy || sending || cur.id !== active) return;
    Y(true);
    Z('');
    try {
      const result = await api('send', extra || payload);
      reset();
      if (!result.targets.length) setOnce(once);
      follow.current = true;
      await refresh();
      input.current?.focus();
    } catch (e) {
      fail(e as Error);
    } finally {
      Y(false);
    }
  }
  function addFiles(list: File[]) {
    Promise.all(list.map(async (f) => readAttachment(f)))
      .then((a) => {
        if (files.length + a.length > 6) throw Error('Attach up to six files.');
        F([...files, ...a]);
      })
      .catch(fail);
  }
  const copy = (s: string) =>
    navigator.clipboard
      .writeText(s)
      .then(() => toast('Copied'))
      .catch(fail);
  const projectForm = (p?: Obj) =>
    open('Project', p || { title: '', root: '', rules: '', memory: '', connections: [], write: false });
  const settingsForm = (key: string) => {
    if (key === 'Models') {
      open(key, {
        models: once?.models ?? settings.models,
        effort: once?.effort ?? settings.effort,
        temporary: !!once,
      });
      void loadModels();
    } else if (key === 'Instructions') open(key, { rules: settings.rules });
    else
      open(key, {
        profile: settings.profile,
        memory: settings.memory,
        imports: settings.imports,
        name: settings.name,
      });
  };
  const book = (m: Obj) =>
    open('Remember', { memory: (settings.memory ? settings.memory + '\n\n' : '') + m.text });
  const list = rooms.filter((x) => !!x.archived === archive && (!query || matches.includes(x.id)));
  function chatRow(r: Room) {
    return (
      <button
        key={r.id}
        className={'row ' + (active === r.id ? 'selected' : '')}
        onClick={() => select(r.id)}
      >
        <MessageSquare />
        <span>{r.title}</span>
        {r.busy && <i className="dot" />}
      </button>
    );
  }
  function tools(m: Obj) {
    act(async () => {
      const preview = m.request.tool === 'files.write' ? await api('tool', { room: active, id: m.id }) : {};
      open('Review action', { ...m, ...preview });
    });
  }
  const editField = (k: string, value: any) => V((v) => ({ ...v, [k]: value }));
  const field = (key: string, title: string, rows = 0, placeholder = '', type = 'text') => (
    <label className="field">
      {title}
      {rows ? (
        <textarea
          rows={rows}
          value={form[key] || ''}
          placeholder={placeholder}
          onChange={(e) => editField(key, e.target.value)}
        />
      ) : (
        <input
          value={form[key] || ''}
          type={type}
          placeholder={placeholder}
          onChange={(e) => editField(key, e.target.value)}
        />
      )}
    </label>
  );
  const visible = cur.messages;
  return (
    <div className={'app ' + (collapsed ? 'collapsed' : '')}>
      {!collapsed && <div className="veil" onClick={() => C(true)} />}
      <aside>
        <div className="brand">
          <img src="/icon.svg" />
          Meetup
          <IconButton title="Hide sidebar" click={() => C(true)}>
            <PanelLeft />
          </IconButton>
        </div>
        <button className="primary new" onClick={() => create()}>
          <SquarePen />
          New chat
        </button>
        <div className="search">
          <Search />
          <input id="search" value={query} onChange={(e) => Q(e.target.value)} placeholder="Search chats" />
          {query ? (
            <IconButton title="Clear" click={() => Q('')}>
              <X />
            </IconButton>
          ) : (
            <kbd>Cmd K</kbd>
          )}
        </div>
        <div className="nav">
          {!query && !archive && (
            <>
              <div className="cap">
                Projects
                <IconButton title="New project" click={() => projectForm()}>
                  <Plus />
                </IconButton>
              </div>
              {!projects.length && (
                <button className="row muted" onClick={() => projectForm()}>
                  <FolderPlus />
                  Create project
                </button>
              )}
              {projects.map((p) => (
                <div key={p.id}>
                  <div className="proj">
                    <button
                      className="row"
                      onClick={() =>
                        E(expanded.includes(p.id) ? expanded.filter((x) => x !== p.id) : [...expanded, p.id])
                      }
                    >
                      <Folder />
                      <span>{p.title}</span>
                      {expanded.includes(p.id) ? <ChevronDown /> : <ChevronRight />}
                    </button>
                    <IconButton title="Edit project" click={() => projectForm(p)}>
                      <Ellipsis />
                    </IconButton>
                    <IconButton title="New project chat" click={() => create(p.id)}>
                      <Plus />
                    </IconButton>
                  </div>
                  {expanded.includes(p.id) && (
                    <div className="nested">{list.filter((r) => r.project === p.id).map(chatRow)}</div>
                  )}
                </div>
              ))}
            </>
          )}
          <div className="cap">
            {query ? 'Results' : archive ? 'Archived' : 'Recent chats'}
            <IconButton title={archive ? 'Show recent' : 'Archived chats'} click={() => AR(!archive)}>
              <Archive />
            </IconButton>
          </div>
          {list.map(chatRow)}
          {!list.length && <p className="empty">No chats here yet.</p>}
        </div>
        <div className="foot">
          <button className="row" onClick={() => settingsForm('Profile & memory')}>
            <Brain />
            Profile & memory
          </button>
          <button className="row" onClick={() => settingsForm('Instructions')}>
            <BookOpen />
            Instructions
          </button>
          <button className="row" onClick={() => open('Connections')}>
            <Plug />
            Connections
          </button>
          <button className="userBar" onClick={() => settingsForm('Models')}>
            <Avatar id="user" name={settings.name} />
            <span>
              {settings.name || 'You'}
              <small>{connected ? 'Local workspace' : 'Reconnecting...'}</small>
            </span>
            <Settings2 />
          </button>
        </div>
      </aside>
      <main>
        <header>
          {collapsed && (
            <IconButton title="Show sidebar" click={() => C(false)}>
              <PanelLeft />
            </IconButton>
          )}
          <div className="crumb">
            {project && (
              <button onClick={() => projectForm(project)}>
                <Folder />
                {project.title}
                <ChevronRight />
              </button>
            )}
            <button className="title" onClick={() => open('Chat settings', cur)}>
              {cur.title}
            </button>
          </div>
          <div className="grow" />
          <button
            className={'secondary modelsButton ' + (once ? 'violet' : '')}
            onClick={() => settingsForm('Models')}
          >
            <Settings2 />
            {once ? 'Models (once)' : 'Models'}
          </button>
          <button
            className="secondary access"
            onClick={() => (project ? projectForm(project) : open('Chat settings', cur))}
          >
            {project?.write ? <ShieldCheck /> : <Lock />}
            {project?.write ? 'Review changes' : 'Read only'}
          </button>
          <IconButton title="Chat settings" click={() => open('Chat settings', cur)}>
            <MoreHorizontal />
          </IconButton>
        </header>
        {!connected && <div className="warning">Reconnecting to Meetup...</div>}
        <section
          className="thread"
          ref={scroll}
          onScroll={(e) => {
            const el = e.currentTarget;
            follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 95;
          }}
        >
          {!visible.length ? (
            <div className="welcome">
              <div className="hello">New conversation</div>
              <h1>Who should weigh in?</h1>
              <p>Tag a teammate to reply, or write a note for later.</p>
              <div className="members">
                {providers.map((id) => (
                  <button
                    className={'member ' + (targets.includes(id) ? 'on' : '')}
                    key={id}
                    onClick={() => tag(id)}
                  >
                    <Avatar id={id} />
                    <strong>{labels[id]}</strong>
                    <small>@{id}</small>
                    {targets.includes(id) ? <Check /> : <Plus />}
                  </button>
                ))}
              </div>
              <button className="all" onClick={() => tag('all')}>
                <UsersRound />
                {targets.length === 3 ? 'Clear selection' : 'Ask all three'}
              </button>
            </div>
          ) : (
            <div className="messages">
              {visible.map((m, i) => (
                <article key={m.id}>
                  <Avatar id={m.by} name={settings.name} />
                  <div className="content">
                    <div className="meta">
                      <b>{author(m.by)}</b>
                      <time>{time(m.at)}</time>
                      {m.by === 'user' && !m.targets?.length && <span className="flag">Note</span>}
                      {m.blind && <span className="flag">No history</span>}
                      {m.model && (
                        <small title={m.model}>
                          {[
                            m.model,
                            m.effort,
                            m.usage?.output_tokens ? m.usage.output_tokens + ' tokens' : '',
                          ]
                            .filter(Boolean)
                            .join(' / ')}
                        </small>
                      )}
                      <div className="actions">
                        <IconButton
                          title="Reply"
                          click={() => {
                            U(m);
                            input.current?.focus();
                          }}
                        >
                          <Reply />
                        </IconButton>
                        <IconButton title="Copy" click={() => copy(m.text)}>
                          <Copy />
                        </IconButton>
                        <IconButton title="Remember this" click={() => book(m)}>
                          <Bookmark />
                        </IconButton>
                        {m.by === 'user' &&
                          !cur.busy &&
                          m === visible.findLast((x) => x.by === 'user') &&
                          !visible.slice(i).some((x) => x.by === 'tool') && (
                            <IconButton
                              title="Edit and replace last turn"
                              click={() => {
                                N(!!m.note);
                                D(m.text);
                                B(m.id);
                                F(m.files || []);
                                O(m.mode);
                                H(m.blind);
                                U(undefined);
                                input.current?.focus();
                              }}
                            >
                              <Pencil />
                            </IconButton>
                          )}
                      </div>
                    </div>
                    {m.quote && (
                      <blockquote>
                        {author(m.quote.by)} - {m.quote.text.slice(0, 280)}
                      </blockquote>
                    )}
                    {m.files?.map((f: Obj, j: number) =>
                      f.image ? (
                        <img className="attachment" key={j} src={'data:' + f.mime + ';base64,' + f.image} />
                      ) : (
                        <details key={j}>
                          <summary>{f.name}</summary>
                          <pre>{f.text}</pre>
                        </details>
                      ),
                    )}
                    {m.by === 'user' ? (
                      <div className="plain">
                        {m.text
                          .split(/(@(?:chatgpt|gemini|codex|claude|all)\b)/gi)
                          .map((s: string, j: number) => (j % 2 ? <mark key={j}>{s}</mark> : s))}
                      </div>
                    ) : m.by === 'tool' ? (
                      <details>
                        <summary>{m.text.split('\n')[0]}</summary>
                        <pre>{m.text}</pre>
                      </details>
                    ) : (
                      <div className="md">
                        <Markup text={m.request ? m.text.split('```meetup')[0] : m.text} />
                      </div>
                    )}
                    {m.request && (
                      <button
                        className="secondary"
                        disabled={m.executed || cur.busy}
                        onClick={() => tools(m)}
                      >
                        {m.executed ? 'Completed' : 'Review'} {m.request.tool}
                        <ChevronRight />
                      </button>
                    )}
                    {['running', 'pending'].includes(m.status) && (
                      <button
                        className="quiet"
                        onClick={() => api('stop', { room: active, id: m.id }).catch(fail)}
                      >
                        <i className="dot" />
                        {m.status === 'pending' ? 'Waiting' : 'Responding'}
                        <Square /> Stop
                      </button>
                    )}
                    {m.error && <div className="warning">{m.error}</div>}
                    {labels[m.by] && !cur.busy && (
                      <button
                        className="retry"
                        onClick={() => {
                          const original = visible.find((x) => x.id === m.parent);
                          if (original) {
                            N(false);
                            D(
                              '@' +
                                m.by +
                                ' ' +
                                original.text.replace(/@(chatgpt|codex|gemini|claude|all)\b/gi, '').trim(),
                            );
                            F(original.files || []);
                            H(!!original.blind);
                            input.current?.focus();
                          }
                        }}
                      >
                        <RefreshCw />
                        Retry in composer
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
        <div className="bottom">
          <div
            className="composer"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              addFiles(Array.from(e.dataTransfer.files));
            }}
          >
            {(quote || edit) && (
              <div className="quote">
                <Reply />
                {edit ? 'Replacing last turn' : author(quote!.by) + ' - ' + quote!.text.slice(0, 84)}
                <IconButton title="Cancel" click={() => (edit ? reset() : U(undefined))}>
                  <X />
                </IconButton>
              </div>
            )}
            {files.length > 0 && (
              <div className="pills">
                {files.map((f, j) => (
                  <button key={j} onClick={() => F(files.filter((_, i) => i !== j))}>
                    <FileText />
                    {f.name}
                    <X />
                  </button>
                ))}
              </div>
            )}
            {showTags && (
              <div className="picker">
                {[...providers, 'all'].map((id) => (
                  <button
                    key={id}
                    onClick={() => {
                      D(draft.replace(/(^|\s)@[\w]*$/, '$1@' + id + ' '));
                      T(false);
                      input.current?.focus();
                    }}
                  >
                    @{id}
                  </button>
                ))}
              </div>
            )}
            <textarea
              ref={input}
              rows={1}
              aria-label="Message"
              placeholder={
                note ? 'Write a note without notifying anyone...' : 'Write a message or type @ to mention...'
              }
              readOnly={sending}
              value={draft}
              onPaste={(e) => {
                if (e.clipboardData.files.length) {
                  e.preventDefault();
                  addFiles(Array.from(e.clipboardData.files));
                }
              }}
              onChange={(e) => {
                D(e.target.value);
                T(!note && /(^|\s)@$/.test(e.target.value));
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  if (draft.trim() || files.length) send();
                }
              }}
            />
            <div className="bar">
              <input
                hidden
                type="file"
                multiple
                ref={upload}
                onChange={(e) => {
                  addFiles(Array.from(e.target.files || []));
                  e.target.value = '';
                }}
              />
              <IconButton title="Attach files" click={() => upload.current?.click()}>
                <Paperclip />
              </IconButton>
              <IconButton
                title="Mention a teammate"
                click={() => {
                  N(false);
                  D(draft + (draft.endsWith('@') ? '' : ' @'));
                  T(true);
                  input.current?.focus();
                }}
              >
                <AtSign />
              </IconButton>
              <IconButton
                title={note ? 'Switch to chat' : 'Save as silent note even if tagged'}
                click={() => {
                  N(!note);
                  T(false);
                }}
              >
                {note ? <Check className="violet" /> : <FileText />}
              </IconButton>
              <span className="divider" />
              <button className={'quiet ' + (blind ? 'violet' : '')} onClick={() => H(!blind)}>
                <Layers3 />
                {blind ? 'No history' : 'Full history'}
              </button>
              {targets.length > 1 && (
                <select aria-label="Reply mode" value={mode} onChange={(e) => O(e.target.value)}>
                  <option value="parallel">Independent</option>
                  <option value="sequential">Sequential</option>
                </select>
              )}
              <div className="grow" />
              <IconButton
                title="Inspect context"
                click={() => act(async () => open('Context', await api('context', payload)))}
              >
                <TextSearch />
              </IconButton>
              {cur.busy ? (
                <button
                  className="send"
                  title="Stop all"
                  onClick={() => api('stop', { room: active }).catch(fail)}
                >
                  <Square />
                </button>
              ) : (
                <button
                  title="Send"
                  className="send"
                  disabled={sending || (!draft.trim() && !files.length)}
                  onClick={() => send()}
                >
                  <ArrowUp />
                </button>
              )}
            </div>
          </div>
          <div className="hint">
            {note
              ? 'Silent note. Mentions will be ignored.'
              : targets.length
                ? 'Reply from ' + targets.map(author).join(', ')
                : draft || files.length
                  ? 'Note only. Nobody will reply.'
                  : 'Only tagged teammates reply.'}
          </div>
        </div>
      </main>

      {modal && (
        <div
          className="shade"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) close();
          }}
        >
          <div className="dialog" role="dialog" aria-label={modal}>
            <div className="dialoghead">
              <h2>{modal}</h2>
              <IconButton title="Close" click={close}>
                <X />
              </IconButton>
            </div>
            <div className="fields">
              {modal === 'Project' && (
                <>
                  {field('title', 'Project name', 0, 'Project name')}
                  {field('root', 'Local folder', 0, '/Users/.../project')}
                  <label className="toggle">
                    <input
                      type="checkbox"
                      checked={!!form.write}
                      onChange={(e) => editField('write', e.target.checked)}
                    />{' '}
                    Allow file changes and MCP requests with review
                  </label>
                  <p>
                    Review each action before it runs. Read-only projects can list and read files with
                    approval. Tool results become part of the shared chat.
                  </p>
                  {field('github', 'GitHub repository', 0, 'https://github.com/...')}
                  {field('notion', 'Notion page', 0, 'https://app.notion.com/...')}
                  {connections.length > 0 && (
                    <>
                      <h3>Connected servers</h3>
                      {connections.map((c) => (
                        <label className="toggle" key={c.id}>
                          <input
                            type="checkbox"
                            checked={form.connections.includes(c.id)}
                            onChange={(e) =>
                              editField(
                                'connections',
                                e.target.checked
                                  ? [...form.connections, c.id]
                                  : form.connections.filter((x: string) => x !== c.id),
                              )
                            }
                          />
                          {c.name} ({c.count} tools)
                        </label>
                      ))}
                    </>
                  )}
                  {field('rules', 'Project instructions', 4)}
                  {field('memory', 'Project memory', 4)}
                </>
              )}
              {modal === 'Chat settings' && (
                <>
                  {field('title', 'Chat name')}
                  <label className="field">
                    Project
                    <select value={form.project} onChange={(e) => editField('project', e.target.value)}>
                      <option value="">Standalone chat</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.title}
                        </option>
                      ))}
                    </select>
                  </label>
                  {field('rules', 'Instructions for this chat', 5)}
                  <label className="toggle">
                    <input
                      type="checkbox"
                      checked={!!form.archived}
                      onChange={(e) => editField('archived', e.target.checked)}
                    />{' '}
                    Archived
                  </label>
                  <button
                    className="secondary"
                    onClick={() => {
                      const a = document.createElement('a');
                      a.href = URL.createObjectURL(
                        new Blob([JSON.stringify(cur, null, 2)], { type: 'application/json' }),
                      );
                      a.download = 'meetup-chat.json';
                      a.click();
                      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
                    }}
                  >
                    <Download />
                    Export transcript
                  </button>
                </>
              )}
              {modal === 'Profile & memory' && (
                <>
                  <p>
                    All participants receive your approved profile and shared memory. Original exports stay on
                    this Mac unless you explicitly share them.
                  </p>
                  {field('name', 'Your name')}
                  {field('profile', 'Shared profile', 5, 'Background, experience and preferences...')}
                  {field('memory', 'Shared memory', 4, 'Facts and decisions to remember...')}
                  <h3>Original memory exports</h3>
                  <button className="secondary" onClick={() => copy(extraction)}>
                    <Copy />
                    Copy extraction prompt
                  </button>
                  <div className="tabs">
                    {providers.map((id) => (
                      <button key={id} onClick={() => I(id)} className={source === id ? 'selected' : ''}>
                        {labels[id]}
                        {form.imports[id] ? ' *' : ''}
                      </button>
                    ))}
                  </div>
                  <textarea
                    rows={6}
                    value={form.imports[source] || ''}
                    onChange={(e) => editField('imports', { ...form.imports, [source]: e.target.value })}
                    placeholder={
                      'Paste the export from ' + labels[source] + ' here. Only you see this draft.'
                    }
                  />
                  <button
                    className="secondary"
                    disabled={!form.imports[source]}
                    onClick={() =>
                      editField('profile', [form.profile, form.imports[source]].filter(Boolean).join('\n\n'))
                    }
                  >
                    <Plus />
                    Append to profile for review
                  </button>
                  <button
                    className="secondary"
                    disabled={!form.imports[source] || cur.busy}
                    onClick={() =>
                      act(async () => {
                        await api('settings', { settings: form });
                        await api('send', {
                          room: active,
                          text: 'Memory export from ' + labels[source],
                          files: [{ name: source + '-memory.txt', text: form.imports[source] }],
                        });
                        close();
                        toast('Shared in this chat as a note');
                      })
                    }
                  >
                    Share export in this chat
                  </button>
                </>
              )}
              {modal === 'Remember' && (
                <>
                  <p>Edit the entry before sharing it across all chats.</p>
                  {field('memory', 'Shared memory', 12)}
                </>
              )}
              {modal === 'Instructions' && (
                <>
                  <p>
                    These instructions go to every participant, in every chat. Project and chat instructions
                    are added after them.
                  </p>
                  {field('rules', 'Global instructions', 14)}
                </>
              )}
              {modal === 'Models' && (
                <>
                  <div className="tabs">
                    <button
                      className={!form.temporary ? 'selected' : ''}
                      onClick={() =>
                        V({ models: settings.models, effort: settings.effort, temporary: false })
                      }
                    >
                      Defaults for all chats
                    </button>
                    <button
                      className={form.temporary ? 'selected' : ''}
                      onClick={() => editField('temporary', true)}
                    >
                      Next message only
                    </button>
                  </div>
                  <p>
                    {form.temporary
                      ? 'Applies to the next tagged message in this chat. A note will not use it.'
                      : 'These choices apply to future messages in all chats.'}{' '}
                    Only tagged teammates reply.
                  </p>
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
                      {health[id] && <p>{health[id]}</p>}
                    </div>
                  ))}
                  <div className="pair modelChecks">
                    <button className="secondary" disabled={loadingModels} onClick={() => loadModels(true)}>
                      <RefreshCw />
                      {loadingModels ? 'Loading...' : 'Refresh models'}
                    </button>
                    <button
                      className="secondary"
                      disabled={working}
                      onClick={() => act(async () => J(await api('status')))}
                    >
                      {working ? 'Checking...' : 'Check sign-ins and Gemini quota'}
                    </button>
                  </div>
                </>
              )}
              {modal === 'Connections' && (
                <>
                  <p>
                    Add a trusted MCP server. Select it inside a project to expose its tools. Access tokens
                    and configuration stay in your local database, unencrypted.
                  </p>
                  {connections.map((c) => (
                    <div className="row" key={c.id}>
                      <Plug />
                      {c.name} <small>{c.count} tools</small>
                      <div className="grow" />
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
                  <h3>Add a server</h3>
                  <div className="tabs">
                    {['Notion', 'GitHub', 'HTTP', 'Local'].map((k) => (
                      <button
                        key={k}
                        onClick={() =>
                          V({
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
                            This command will run as your Mac user when you connect or approve a tool. Only
                            add trusted executables.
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
                            if (res.url) V({ urlToOpen: res.url });
                            else {
                              V({});
                              toast('Connected');
                            }
                          })
                        }
                      >
                        {working ? 'Connecting...' : 'Connect'}
                      </button>
                    </>
                  )}
                  {form.urlToOpen && (
                    <a href={form.urlToOpen} target="_blank" rel="noreferrer">
                      Complete sign-in in a new tab
                    </a>
                  )}
                </>
              )}
              {modal === 'Context' && (
                <>
                  <p>
                    {form.targets.length
                      ? 'Preview for ' + author(form.targets[0])
                      : 'No recipients. Sample context for ChatGPT.'}{' '}
                    Models receive images separately. CLI settings may add further instructions.
                  </p>
                  <pre>{form.prompt}</pre>
                </>
              )}
              {modal === 'Review action' && (
                <>
                  <p>
                    Project: {project?.title} {project?.root}. The result will be saved in this chat and
                    shared on the next mention.
                  </p>
                  <h3>{form.request.tool}</h3>
                  <pre>{form.diff ?? JSON.stringify(form.request.args, null, 2)}</pre>
                </>
              )}
            </div>
            <div className="buttons">
              <button className="secondary" onClick={close}>
                {['Connections', 'Context'].includes(modal) ? 'Close' : 'Cancel'}
              </button>
              {!['Context', 'Connections'].includes(modal) && (
                <button
                  className="primary"
                  disabled={working}
                  onClick={() =>
                    act(async () => {
                      if (modal === 'Project') {
                        const p = await api('project', { project: form });
                        if (!form.id) {
                          const n = await api('new', { project: p.id });
                          select(n.id);
                          E([...expanded, p.id]);
                        }
                      } else if (modal === 'Chat settings') {
                        await api('room', {
                          room: active,
                          title: form.title,
                          rules: form.rules,
                          archived: form.archived,
                          project: form.project,
                        });
                        if (form.archived) {
                          const next = rooms.find((x) => x.id !== active && !x.archived);
                          select(next?.id || (await api('new')).id);
                        }
                      } else if (modal === 'Review action') {
                        await api('tool', {
                          room: active,
                          id: form.id,
                          revision: form.revision,
                          approved: true,
                        });
                      } else if (modal === 'Models') {
                        const choices = { models: form.models, effort: form.effort };
                        if (form.temporary) setOnce(choices);
                        else {
                          await api('settings', { settings: choices });
                          setOnce(undefined);
                        }
                      } else await api('settings', { settings: form });
                      close();
                      toast(modal === 'Review action' ? 'Result added to chat' : 'Saved');
                    })
                  }
                >
                  {working
                    ? 'Saving...'
                    : modal === 'Review action'
                      ? 'Approve once'
                      : modal === 'Project' && !form.id
                        ? 'Create project'
                        : modal === 'Models' && form.temporary
                          ? 'Use once'
                          : 'Save changes'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {(tip || error) && (
        <button
          className={'toast ' + (error ? 'bad' : '')}
          onClick={() => {
            Z('');
            P('');
          }}
        >
          {error || tip}
          <X />
        </button>
      )}
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
