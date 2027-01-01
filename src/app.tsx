import { AccountMenu, ChatMenu, ComposeMenu } from './Controls';
import {Transfer} from './Transfer';
import { AlertToggle, Alerts, Schedule } from './Schedule';
import { Workbench } from './Workbench';
import { Brief } from './Brief';
import { RunControls, Inbox, Evidence } from './Inbox';
import {Development} from './Development';
import {ProjectAccess} from './ProjectAccess';
import { GoogleDocs, type GoogleStatus } from './GoogleDocs';
import { WorkspacePicker, MacStatus, type Companion } from './Mac';
import { MacGit } from './MacGit';
import { Reconnect, accountMessage, needsLogin } from './Reconnect';
import { ProviderHealth } from './ProviderHealth';
import {post, Avatar, IconButton, extraction, readAttachment} from './chat-ui';
import { UpdateShortcut } from './UpdateShortcut';
import { chatRows, checkSummary, hasDrafts, waitForRelease, safeToReload, profileOnReload } from '../presentation.mjs';
import { Backups, SearchResults } from './History';
import React, { useRef, useState, useEffect, useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { Transcript, Markup, Picture } from './Transcript';
import {
  Plus,
  Square,
  ArrowUp,
  PanelLeft,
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
  CornerDownRight,
  ChevronDown,
  Archive,
  AtSign,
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
  BookOpen,
  Unplug,
  SquarePen,
  ListChecks,
  FolderOpen,
} from 'lucide-react';
import {
  people,
  recipients,
  route,
  completion,
  suggestions,
  capabilities,
  taskStates,
  taskOwners,
} from '../core.mjs';
import { ModelSettings, type Choices } from './Models';
import { LanAccount, lan, signOut, lockScreen } from './LanAccount';
import { ProfilePicker } from './Profiles';
import { modelTask } from '../model-policy.mjs';
import { imageCommand, composerMode, workspaceMode, needsInterpretation } from '../intent.mjs';
import './style.css';
import './shell.css';

const permissions: Record<string, string> = {
  read: 'Read only',
  review: 'Review changes',
  trusted: 'Trusted development',
};
const modeNames: Record<string, string> = { discuss: 'Discuss', plan: 'Plan', build: 'Build' };
type Obj = Record<string, any>;
type Room = {
  imported?: {key:string};
  id: string;
  title: string;
  rules: string;
  project: string;
  archived?: boolean;
  busy?: boolean;
  messages: Obj[];
  count?: number;
  preview?: string;
  estimated?: number;
  continueLast?: boolean;
  autoCompact?: boolean;
  budget?: number;
  persistent?: boolean;
  devSessions?: boolean;
  compact?: Obj;
  parentRoom?: string;
  draftId?: string;
  decisions?: Obj[];
};
type State = { accounts?: Obj; macAccounts?: Obj; google?: GoogleStatus; companion?: Companion; rehearsal?: boolean; installRoot?: string; settings: Obj; projects: Obj[]; rooms: Room[]; connections: Obj[] };
function ProposalVersion({ patch }: { patch: Obj }) {
  if (!patch.proposalId) return null;
  return (
    <small title={patch.proposalId}>
      Proposal {patch.proposalId.slice(0, 8)} / Revision {patch.revision}
      {patch.parentRevision && ' from revision ' + patch.parentRevision}
      {' / Base '}{patch.baseSnapshot.slice(0, 8)}
      {' / Draft '}{patch.sourceSnapshot.slice(0, 8)}
    </small>
  );
}

const labels: Record<string, string> = people;
const providers = ['chatgpt', 'gemini', 'claude'];
const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
function Meetup() {
  // History state belongs to this tab's entry. Fresh visits still show the picker.
  const [id, setId] = useState<string>(() => {
    if (!lan) return profileOnReload(history.state);
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
    return nav?.type === 'reload' ? history.state?.unlocked || '' : '';
  });
  useEffect(() => {
    if (!lan) return;
    const restore = (event: PageTransitionEvent) => { if (event.persisted) lockScreen(); };
    window.addEventListener('pageshow', restore);
    return () => window.removeEventListener('pageshow', restore);
  }, []);
  function choose(next: string) {
    history.replaceState(lan ? { unlocked: next } : { ...history.state, meetupProfile: next === 'default' ? next : '' }, '');
    setId(next);
  }
  return id ? (
    <App key={id} profileId={id} switchProfile={() => choose('')} />
  ) : (
    <ProfilePicker post={post} choose={choose} />
  );
}

function App({ profileId, switchProfile }: { profileId: string; switchProfile: () => void }) {
  const api = (action: string, payload: Obj = {}) => post(action, payload, profileId);
  const chatKey = profileId === 'default' ? 'meetupChat' : 'meetupChat:' + profileId;

  const [checking, setChecking] = useState('');
  const [updateStep, setUpdateStep] = useState('');
  const [outdated, setOutdated] = useState(false);
  const initialRelease = useRef<string | undefined>(undefined);
  const [paths, setPaths] = useState<string[]>([]),
    [cursor, setCursor] = useState(0),
    [choice, setChoice] = useState(0);
  const retrySend = useRef<{body:string; id:string} | null>(null);
  const [selectedMode, setSelectedMode] = useState<{ key: string; value: string }>();
  const [access, setAccess] = useState(''),
    [delegation, setDelegation] = useState(false);
  const [independent, setIndependent] = useState(''),
    [review, setReview] = useState('');
  const [once, setOnce] = useState<Choices>();
  const [state, S] = useState<State>(),
    [room, R] = useState<Room>(),
    [active, A] = useState(localStorage.getItem(chatKey) || ''),
    [collapsed, C] = useState(innerWidth < 780),
    [query, Q] = useState(''),
    [jump, setJump] = useState<Obj>(),
    [archive, AR] = useState(false),
    [expanded, E] = useState<string[]>([]);
  useEffect(() => {
    const narrow = matchMedia('(max-width: 779px)');
    const collapse = () => { if (narrow.matches) C(true); };
    narrow.addEventListener('change', collapse);
    return () => narrow.removeEventListener('change', collapse);
  }, []);
  const [note, N] = useState(false);
  const [draft, D] = useState(''),
    [files, F] = useState<Obj[]>([]),
    [quote, U] = useState<Obj>(),
    [edit, B] = useState(''),
    [mode, O] = useState('auto'),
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
    setPaths([]);
    refresh().catch(fail);
    const stream = new EventSource('/events?profile=' + encodeURIComponent(profileId)+'&room='+encodeURIComponent(active));
    stream.onopen = () => {
      K(true);
      api('version')
        .then(({ release }) => {
          if (!release) return;
          initialRelease.current ??= release;
          setOutdated(initialRelease.current !== release);
        })
        .catch(() => {});
      refresh().catch(fail);
    };
    stream.onerror = () => {
      K(false);
      if (location.protocol === 'https:') void api('version').catch(() => {});
    };
    let timer: number|undefined;
    stream.onmessage = () => {
      if(timer===undefined) timer=window.setTimeout(()=>{timer=undefined;refresh().catch(fail)},60);
    };
    stream.addEventListener('progress',event=>{
      const {room:id,id:message,...patch}=JSON.parse(event.data);
      R(old=>old?.id!==id || !old?.busy ? old : {...old,messages:old.messages.map(m=>
        m.id===message && ['running','pending'].includes(m.status)?{...m,...patch,status:'running'}:m)});
    });
    return () => {
      epoch.current++;
      window.clearTimeout(timer);
      stream.close();
    };
  }, [active]);
  useLayoutEffect(() => {
    if (!jump || jump.room !== active || room?.id !== active) return;
    const el = document.getElementById('message-' + jump.message);
    if (el) {
      follow.current = false;
      el.scrollIntoView({ block: 'center' });
    } else toast('Message changed. Search again.');
  }, [jump, room?.id, active]);
  useEffect(() => {
    const onkey = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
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
    if (el && !CSS.supports('field-sizing', 'content')) {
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
    setAccess('');
    O('auto');
    setDelegation(false);
    setIndependent('');
    setReview('');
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
  const unsent = hasDrafts(active, { draft, files, edit, quote, review, independent, once }, drafts.current);
  const reloadSafe = useRef(false);
  const updateRoom = useRef('');
  useLayoutEffect(() => {
    reloadSafe.current = safeToReload(unsent, sending, modal, form.room, active, updateRoom.current);
    return () => { reloadSafe.current = false; };
  });
  function select(id: string) {
    if (sending) return;
    setJump(undefined);
    if (id !== active) {
      drafts.current[active] = {
        draft,
        files,
        quote,
        edit,
        mode,
        blind,
        note,
        once,
        independent,
        review,
        access,
      };
      const old = drafts.current[id];
      reset();
      if (old) {
        D(old.draft);
        setAccess(old.access || '');
        F(old.files);
        U(old.quote);
        B(old.edit);
        O(old.mode || 'auto');
        H(old.blind);
        N(old.note);
        setOnce(old.once);
        setIndependent(old.independent || '');
        setReview(old.review || '');
      }
      A(id);
      localStorage.setItem(chatKey, id);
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
  const patches = React.useMemo(() => room?.messages.filter(m => m.patch).reverse() || [], [room]);
  const lastUser = React.useMemo(() => room?.messages.findLast(m => m.by === 'user'), [room]);
  if (!state || !room || active !== room.id)
    return <div className="loader">{error || 'Opening Meetup...'}</div>;
  const { settings, projects, rooms, connections } = state;
  const mac = state.companion;
  const macFolder = mac?.shares.find(s => s.root === form.root);
  const macProject = !!form.root?.startsWith('mac:');
  const projectConnections = macFolder?.freecad && mac?.tools.length
    ? [...connections, {id:'mac-freecad',name:'FreeCAD on Mac (read only)', count:mac.tools.length}]
    : connections;
  const developer = settings.developerMode === true;
  const cur = room,
    project = projects.find((p) => p.id === cur.project);
  const before =
    edit || independent
      ? cur.messages.slice(
          0,
          cur.messages.findIndex((m) => m.id === (edit || independent)),
        )
      : cur.messages;
  const targets = route(draft, before, note, cur.continueLast !== false) as string[];
  const trigger = showTags ? completion(draft, cursor) : null;
  const choices = suggestions(trigger, paths) as string[];
  function complete(item: string) {
    if (!trigger) return;
    const end = trigger.from + item.length + 1;
    D(draft.slice(0, trigger.from) + item + ' ' + draft.slice(trigger.to).replace(/^ /, ''));
    T(false);
    setChoice(0);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(end, end);
    });
  }
  function suggest(text: string, pos: number) {
    setCursor(pos);
    setChoice(0);
    const t = completion(text, pos);
    T(!!t && !note);
    if (t?.kind === '#' && project?.root && (!paths.length || !t.query))
      api('paths', { room: active, blind, independent }).then(setPaths).catch(fail);
  }
  function decision(m?: Obj) {
    open('Decision', { text: m?.text || '', id: m?.id, project: !!project });
  }
  function opinion(m: Obj) {
    const original = m.by === 'user' ? m : cur.messages.find((x) => x.id === m.parent);
    if (!original) return;
    open('Second opinion', {
      id: original.id,
      provider: providers.find((k) => k !== m.by),
      text: original.text.replace(/@(chatgpt|codex|claude|gemini|all)\b/gi, '').trim(),
      files: original.files || [],
    });
  }
  const activeTarget = targets.length === 1 && !recipients(draft).length && !note;
  const action = (type: string, p: Obj = {}) => api(type, { room: active, ...p });
  const quick = (type: string, p: Obj = {}) =>
    act(async () => {
      await action(type, p);
      close();
    });
  const compact = (provider?: string) =>
    act(async () => open('Compact history', await action('summary', { provider })));
  const inspectChanges = (id: string) =>
    act(async () => open('Review changes', { id, ...(await action('patch', { id })) }));
  const estimate = (cur.estimated || 0) + Math.ceil(draft.length / 4);
  const contextOptions = () =>
    open('Conversation', {
      autoCompact: cur.autoCompact !== false,
      continueLast: cur.continueLast !== false,
      persistent: !!cur.persistent, devSessions:!!cur.devSessions,
      budget: cur.budget || 70000,
    });

  const author = (by: string) => labels[by] || (by === 'tool' ? 'Tool result' : settings.name || 'You');
  const tag = (id: string) => {
    N(false);
    let s = draft.replace(/(^|\s)@$/, '$1');
    if (id === 'all') {
      s = s.replace(/@(claude|gemini|codex|chatgpt|all)\b\s*/gi, '');
      if (targets.length !== 3) s = '@all ' + s;
    } else if (!activeTarget && targets.includes(id)) {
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
  // Draft overrides (review, retry, edit) expire on send. Only an explicit
  // selector change sets a preference for this browser, profile, chat and workspace.
  const modeKey = JSON.stringify(['meetupMode', profileId, active, project?.id, project?.workspaceKey]);
  const pref = (cur as Obj).preference;
  const savedMode = pref && pref.project === project?.id && pref.workspaceKey === project?.workspaceKey
    ? pref.mode : selectedMode?.key === modeKey ? selectedMode.value : localStorage.getItem(modeKey);
  const generating = !note && imageCommand(draft);
  const chosen = generating ? 'discuss' : composerMode(access, savedMode, project);
  const preview = workspaceMode(
    { text: draft, access: chosen, independent, review, blind, quote, files, flow: mode === 'lead' ? 'lead' : undefined, mode: ['auto','lead','debate','synthesis'].includes(mode) ? 'team' : mode },
    before,
    project,
    targets,
  );
  const routing = needsInterpretation(
    { access: chosen, text: draft, independent, review },
    preview,
    project,
    targets,
  );
  if (cur.draftId && !blind) preview.autoApply = false;
  const recipient = targets[0];
  const modelLabel = (once?.models?.[recipient] ?? settings.models[recipient]) ||
    ((once?.effort?.[recipient] ?? settings.effort[recipient])
      ? 'Provider default'
      : routing ? 'Auto by task' : 'Auto / ' + modelTask(preview.access, draft));
  const native = targets.length > 0 && (routing || preview.access !== 'discuss');
  const team = targets.length > 1 && project?.write && (routing || preview.access === 'build');
  const split=team&&!routing&&!cur.draftId&&!blind&&!independent&&!delegation;
  const cleanMode=mode==='worktrees'&&!split?'auto':['lead','synthesis','debate'].includes(mode)?'auto':mode;
  const workflow =
    team && cleanMode === 'auto' ? 'team' : cleanMode === 'auto' || (cleanMode === 'team' && !team) ? 'parallel' : cleanMode;
  const canLead=!generating&&!note&&!blind&&!independent&&!!targets.length;
  const flow=canLead&&(mode==='lead'||(targets.length>1&&!routing&&preview.access!=='build'&&['debate','synthesis'].includes(mode)))?mode:undefined;
  const payload = {
    expected: targets,
    preview: { ...preview, draftId: cur.draftId, cursor: before.at(-1)?.id },
    workspaceKey: project?.workspaceKey,
    access: chosen,
    delegation: !generating && !project?.root?.startsWith('mac:') && delegation,
    independent,
    review,
    room: active,
    text: draft,
    files,
    mode: flow==='lead'?'team':flow?'parallel':workflow,
    flow,
    note,
    blind,
    quote: quote?.id,
    edit,
    once,
  };
  async function send(extra?: Obj) {
    if (cur.busy || sending || cur.id !== active) return;
    if (!extra && native && !project?.workspaceKey) {
      open('Native workspace', {});
      return;
    }
    Y(true);
    Z('');
    try {
      const body = JSON.stringify(extra || payload);
      if (retrySend.current?.body !== body) retrySend.current = {body, id: crypto.randomUUID()};
      const result = await api('send', {...(extra || payload), requestId: retrySend.current.id});
      retrySend.current = null;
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
    open('Project', p || { title: '', root: '', rules: '', memory: '', connections: [], permission: 'read' });
  const settingsForm = (key: string) => {
    if (key === 'Models') {
      open(key, {
        models: once?.models ?? settings.models,
        effort: once?.effort ?? settings.effort,
        temporary: !!once,
      });
    } else if (key === 'Instructions') open(key, { rules: settings.rules });
    else
      open(key, {
        developerMode: developer,
        profile: settings.profile,
        memory: settings.memory,
        imports: settings.imports,
        name: settings.name,
      });
  };
  const book = (m: Obj) =>
    open('Remember', { memory: (settings.memory ? settings.memory + '\n\n' : '') + m.text });
  const list = rooms.filter((x) => !!x.archived === archive);
  const recent = list.filter(r => archive || !expanded.includes(r.project));
  const projectAccess = project?.root ? permissions[project.permission] || 'Ask each turn' : '';
  const dialogTitle = modal === 'Chat backups' && profileId === 'default' ? 'Import & backups'
    : modal === 'Conversation' ? 'History & context' : modal;
  function chatRow(r: Room) {
    return (
      <button
        key={r.id}
        className={'row ' + (active === r.id ? 'selected' : '')}
        onClick={() => select(r.id)}
      >
        <span title={r.title}>{r.title}</span>
        {r.busy && <i className="dot" />}
      </button>
    );
  }
  function tools(m: Obj) {
    act(async () => {
      const preview = (m.historyRequest || m.request.tool === 'files.write') ? await api('tool', { room: active, id: m.id }) : {};
      open('Review action', { ...m, ...preview });
    });
  }
  const editField = (k: string, value: any) =>
    V((v) => ({
      ...v,
      [k]: value,
      ...(modal === 'Project' && (k === 'root' || k === 'permission') ? {milestones:'',console:false} : {}),
      ...(k === 'root' && modal === 'Project' && v.permission === 'trusted' ? { permission: 'read' } : {}),
    }));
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
  const tasks: Obj[] = project?.tasks || [];
  const ownerNames: Record<string, string> = taskOwners;
  function reviewTask(suggestion: Obj) {
    const task = tasks.find((t) => t.id === suggestion.id);
    if (project?.id !== suggestion.project || !task || task.version !== suggestion.version) {
      toast('Task changed. Check the current board.');
      return;
    }
    open('Task', { ...task, status: suggestion.status, detail: suggestion.detail, suggested: true });
  }
  const feedbackBlocked = !!(draft || files.length || edit || quote || independent || review);
  const visible = cur.messages;
  function retryMessage(m: Obj) {
    const original = visible.find(x => x.id === m.parent);
    if (!original) return;
    if(feedbackBlocked && !window.confirm("Replace the current draft with this retry?")) return;
    close();
    reset();
    setAccess(original.automatic ? 'auto' : original.access || 'auto');
    D('@' + m.by + ' ' + original.text.replace(/@(chatgpt|codex|gemini|claude|all)\b/gi, '').trim());
    F((original.files || []).filter((file: Obj) => !file.ref));
    H(!!original.blind);
    input.current?.focus();
  }
  function editLastMessage(m: Obj) {
    close();
    reset();
    setAccess(m.automatic ? 'auto' : m.access || 'auto');
    N(!!m.note);
    D(m.text);
    B(m.id);
    F((m.files || []).filter((f: Obj) => !f.ref));
    O(m.mode || 'auto');
    H(!!m.blind);
    input.current?.focus();
  }
  const shared = patches.find((m) => m.id === cur.draftId);
  const pending = patches.filter((m) => m.patch.state === 'pending');
  const installed = profileId === 'default' && state.installRoot &&
    project?.root === state.installRoot && project?.permission === 'trusted';
  const applied = patches.find(m => m.patch.state === 'applied');
  function installUpdate(update: Obj, proposal?: string) {
    act(async () => {
      updateRoom.current = active;
      let appliedHere = false;
      try {
        if (proposal) {
          await action('patch', { id: proposal, confirm: true, reverse: false });
          appliedHere = true;
          close();
        }
        setUpdateStep('Verifying checkout...');
        const { release } = await action('deployLocal', {
          workspaceKey: project?.workspaceKey,
          revision: update.revision,
          confirm: true,
        });
        setUpdateStep('Checking restart...');
        await waitForRelease(() => api('version'), release, update.current,
          () => new Promise<void>(resolve => window.setTimeout(resolve, 1000)));
        if (reloadSafe.current) location.reload();
        else setOutdated(true);
      } catch (e) {
        if (appliedHere) throw Error('Changes applied. Update incomplete. ' + (e as Error).message);
        throw e;
      } finally {
        setUpdateStep('');
      }
    });
  }
  function openChanges() {
    act(async () => {
      const entries = await Promise.all(pending.map(async (m) => {
        try {
          return [m.id, await action('patch', { id: m.id, statusOnly: true })];
        } catch {
          return [m.id, { unavailable: true }];
        }
      }));
      const update = installed && !cur.draftId
        ? await action('deployPreview').catch((e: Error) => ({ error: e.message }))
        : null;
      open('Changes', { statuses: Object.fromEntries(entries), update, room: active });
    });
  }
  function patchControls(m: Obj, show: 'all' | 'primary' | 'more' = 'all') {
    const openChange = ['pending', 'applied'].includes(m.patch.state);
    return (
      <div className="pills">
        {show !== 'more' && (openChange ? (
          <button disabled={cur.busy} onClick={() => inspectChanges(m.id)}>
            {m.patch.state === 'pending' ? 'Review changes' : 'Review undo'} ({m.patch.files.length})
          </button>
        ) : (
          <span className="flag">{m.patch.state}</span>
        ))}
        {show !== 'primary' && !openChange && (
          <button
            onClick={() =>
              act(async () =>
                open('Context', { prompt: (await action('patch', { id: m.id })).diff, history: true }),
              )
            }
          >
            View saved diff
          </button>
        )}
        {show !== 'primary' && m.patch.state === 'pending' && (
          <>
            <button
              disabled={cur.busy}
              onClick={() => quick('draft', { id: cur.draftId === m.id ? '' : m.id })}
            >
              {cur.draftId === m.id ? 'Use checkout' : 'Use as draft'}
            </button>
            <button disabled={cur.busy} onClick={() => quick('archivePatch', { id: m.id })}>
              Archive proposal
            </button>
          </>
        )}
        {show !== 'primary' && <button
          onClick={() => {
            close();
            setReview(m.id);
            setAccess('discuss');
            input.current?.focus();
          }}
        >
          Attach diff for review
        </button>}
        {show !== 'primary' && openChange && (
          <button
            disabled={!!cur.busy}
            onClick={() =>
              open('Run checks', { id: m.id, applied: m.patch.state === 'applied', command: 'verify' })
            }
          >
            {m.patch.check?.ok === false ? 'Check failed / Run again' : 'Run checks'}
          </button>
        )}
      </div>
    );
  }
  return (
    <div className={'app ' + (collapsed ? 'collapsed' : '')}>
      {!collapsed && <div className="veil" onClick={() => C(true)} />}
        <aside>
          <div className="brand">
            <img src="/icon.svg" alt="" />
            Meetup
            <IconButton title="Hide sidebar" click={() => C(true)}>
              <PanelLeft />
            </IconButton>
          </div>
          <div className="search">
            <Search />
            <input
              id="search"
              value={query}
              onChange={(e) => Q(e.target.value)}
              maxLength={200}
              aria-label="Search chats and messages"
              placeholder="Search"
            />
            {query ? (
              <IconButton title="Clear" click={() => Q('')}>
                <X />
              </IconButton>
            ) : (
              <kbd>Cmd K</kbd>
            )}
          </div>
          <button className="row new" onClick={() => create()}>
            <SquarePen />
            New chat
          </button>
          <button className="row inboxLink" onClick={() => open('Work inbox')}>
            <ListChecks />
            Work inbox{' '}
            <small>{rooms.filter((r: any) => !r.archived && (r.busy || r.work?.needs)).length || ''}</small>
          </button>
          <div className="nav">
            {!query.trim() && !archive && (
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
                    <div className={'proj' + (p.id === project?.id ? ' current' : '')}>
                      <button
                        aria-expanded={expanded.includes(p.id)}
                        title={p.title}
                        className="row"
                        onClick={() =>
                          E(
                            expanded.includes(p.id)
                              ? expanded.filter((x) => x !== p.id)
                              : [...expanded, p.id],
                          )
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
            {query.trim() ? (
              <SearchResults
                api={api}
                query={query}
                projects={projects}
                author={author}
                version={rooms
                  .map((r) => [r.id, r.count, r.title, r.archived, r.project, r.busy, r.preview].join('/'))
                  .join('|')}
                jump={(hit) => {
                  if (sending) return;
                  select(hit.room);
                  if (hit.message) setJump({ ...hit });
                }}
              />
            ) : (
              <>
                <div className="cap">
                  {archive ? 'Archived' : recent.length || !list.length ? 'Recent chats' : 'Archive'}
                  <IconButton title={archive ? 'Show recent' : 'Archived chats'} click={() => AR(!archive)}>
                    <Archive />
                  </IconButton>
                </div>
                {recent.map(chatRow)}
                {!list.length && <p className="empty">No chats here yet.</p>}
              </>
            )}
          </div>
          <div className="foot">
            <AccountMenu
              owner={profileId === 'default'}
              name={settings.name || 'You'}
              open={open}
              settings={settingsForm}
              busy={working || sending}
              connected={connected}
              switchUser={() => {
                if (
                  unsent &&
                  !window.confirm('Switching profiles discards unsent drafts in this tab. Continue?')
                )
                  return;
                if (lan) void signOut(profileId);
                else switchProfile();
              }}
            />
          </div>
        </aside>

      <main className={visible.length?'':'emptyChat'}>
        <Alerts profile={profileId} rooms={rooms}/>
          <header>
            {collapsed && (
              <IconButton title="Show sidebar" click={() => C(false)}>
                <PanelLeft />
              </IconButton>
            )}
            <div className="crumb">
              {project && (
                <button title="Project brief" onClick={() => open('Project brief')}>
                  <span>{project.title}</span>
                  <ChevronRight />
                </button>
              )}
              <button className="title" title={cur.title} onClick={() => open('Chat settings', cur)}>
                {cur.title}
              </button>
            </div>
            <div className="grow" />
            {project?.root && (
              <button
                className="access"
                title={'Project permissions / ' + projectAccess}
                onClick={() => projectForm(project)}
              >
                {project.write ? <ShieldCheck /> : <Lock />}
                <span>{project.permission === 'trusted' ? 'Trusted' : projectAccess}</span>
              </button>
            )}
            {pending.length > 0 && project?.root && (
              <button title="Pending changes" className="pendingLink" onClick={openChanges}>
                <FileText />
                <span>Changes</span> <b>{pending.length}</b>
              </button>
            )}
            {project?.root && project.workspaceKey && (
              <button
                aria-label="Workspace"
                title="Workspace"
                className="taskButton"
                onClick={() => open('Workspace')}
              >
                <FolderOpen />
                <span>Workspace</span>
              </button>
            )}
            <ChatMenu
              project={!!project}
              edit={() => projectForm(project)}
              tasks={tasks.filter((t) => !['Done', 'Deferred'].includes(t.status)).length}
              changes={openChanges}
              chat={() => open('Chat settings', cur)}
              open={open}
              workspace={!!project?.root}
              access={projectAccess}
            />
          </header>

        <Development user={lastUser} messages={cur.messages} busy={cur.busy} inspect={inspectChanges}
          continueRun={text=>{if(!draft.trim()&&!files.length){D(text);setAccess('plan');input.current?.focus()}else toast('Save the current draft first.')}} />
        {state.rehearsal && <div className="updateNotice" role="status">Read-only migration preview. Continue chatting on the workstation.</div>}
        {installed && applied && !cur.draftId && !cur.busy && !outdated && !updateStep && (
          <UpdateShortcut key={JSON.stringify([active, project?.workspaceKey, applied.id])}
            load={() => action('deployPreview')} disabled={working || sending}
            install={update => installUpdate(update)} />
        )}
        {updateStep && <div className="updateNotice" role="status">{updateStep}</div>}
        {outdated && !updateStep && (
          <div className="updateNotice">
            A new version is running. Save your drafts before reloading.
            <button className="secondary" onClick={() => {
              if (!unsent || window.confirm('Reloading discards unsent drafts in this tab. Continue?'))
                location.reload();
            }}>
              Reload
            </button>
          </div>
        )}
        {!connected && <div className="warning">Reconnecting to Meetup...</div>}
        <section
          className="thread"
          ref={scroll}
          onScroll={(e) => {
            const el = e.currentTarget;
            follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 95;
          }}
        >
          {!!visible.length && (
            <Transcript room={cur} state={state} jump={jump} working={working} blocked={feedbackBlocked}>
              {() => {
                const renderMessage = (m: Obj, i: number) => (
                <article key={m.id} id={'message-' + m.id}
                  className={jump?.room === active && jump?.message === m.id ? 'historyMatch' : ''}>
                  <Avatar id={m.by} name={settings.name} />
                  <div className="content">
                    <div className="meta">
                      <b>{author(m.by)}</b>
                      {m.execution && <span className="flag">{m.execution}</span>}
                      <time>{time(m.at)}</time>
                      {m.scheduled&&<span className="flag">Scheduled</span>}
                      {m.historical && <span className="flag">{cur.imported?.key.startsWith('codex/')?'Codex history':'Historical'}</span>}
                      {!m.historical && m.by === 'user' && !m.targets?.length && <span className="flag">Note</span>}
                      {developer && m.access && (m.access !== 'discuss' || (m.automatic && m.targets?.length > 0)) && (
                        <span className="flag">
                          {m.automatic ? 'Auto / ' : ''}
                          {modeNames[m.access]}
                        </span>
                      )}
                      {developer && m.role && <span className="flag">{m.role}</span>}
                      {m.blind && <span className="flag">No history</span>}
                      {developer && m.model && (
                        <small title={m.model}>
                          {[
                            m.model,
                            m.modelTask,
                            m.modelReason,
                            m.effort ? m.effort + ' effort' : m.modelReason && 'Default effort',
                            m.usage?.output_tokens ? m.usage.output_tokens + ' tokens' : '',
                          ]
                            .filter(Boolean)
                            .join(' / ')}
                        </small>
                      )}
                      {m.pinned && <span className="flag">Pinned</span>}
                      {m.independent && <span className="flag">Independent</span>}
                      <div className="actions">
                        <IconButton title="Message options" click={() => open('Message options', m)}>
                          <MoreHorizontal />
                        </IconButton>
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
                      </div>
                    </div>
                    {m.quote && (
                      <blockquote>
                        {author(m.quote.by)} - {m.quote.text.slice(0, 280)}
                      </blockquote>
                    )}
                    {m.files?.map((f: Obj, j: number) =>
                      f.image ? (
                        <Picture key={j} name={f.name} src={'data:' + f.mime + ';base64,' + f.image} />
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
                      <details className={m.check ? 'runLog' : undefined}
                        open={!!(developer && m.check) ||
                          (jump?.room === active && jump?.message === m.id)}>
                        <summary className={m.check?.ok === false ? 'warning' : undefined}>
                          {m.check
                            ? !developer && m.check.ok === false ? 'Checks failed or incomplete. Show details' : checkSummary(m.check, m.text)
                            : !developer && m.text.startsWith('Reverted ') ? 'Changes undone' : m.text.split('\n')[0]}
                        </summary>
                        <pre>{m.text}</pre>
                      </details>
                    ) : (
                      <div className="md">
                        <Markup text={m.request && jump?.message !== m.id ? m.text.split('```meetup')[0] : m.text} />
                      </div>
                    )}
                    {developer && m.activity?.length > 0 && (
                      <details className="activity">
                        <summary>
                          Activity ({m.activity.length})
                          {m.status === 'running' && <span className="liveAction">{m.activity.at(-1)}</span>}
                        </summary>
                        <pre>{m.activity.join('\n')}</pre>
                      </details>
                    )}
                    {!developer&&m.role&&<small className="runRole">{m.reviewFocus||m.role}</small>}
                    {m.contextSources?.length>0&&<small>Context / {m.contextSources.map((s:Obj)=>s.name).join(', ')}</small>}
                    {developer && m.snapshot && <small>Review source {m.snapshot.slice(0, 12)}</small>}
                    {m.quota && <div className="warning">{m.quota}</div>}
                    {m.warning && <div className="warning">{m.warning}</div>}
                    {m.taskSuggestion && project?.id === m.taskSuggestion.project && (
                      <button className="secondary" onClick={() => reviewTask(m.taskSuggestion)}>
                        <ListChecks />
                        Review {m.taskSuggestion.id} update
                      </button>
                    )}
                    {m.check && (
                      <div className="checkReport">
                        {developer && (
                          <>
                            <div>
                              {m.check.runs.map((run: Obj) => (
                                <span className={run.ok ? 'passed' : 'failed'} key={run.command}>
                                  {run.command === 'npm' ? 'npm test' : run.command} /{' '}
                                  {run.ok ? 'Passed' : 'Failed'}
                                  {run.exitCode != null && ' (' + run.exitCode + ')'}
                                </span>
                              ))}
                            </div>
                            <small>
                              {m.check.snapshot && <>Source {m.check.snapshot.slice(0, 12)} / </>}
                              {m.check.attempts === 2 && 'Rechecked after one repair / '}
                              {m.check.dependencies
                                ? 'Installed packages copied'
                                : 'No installed packages copied'}
                              {m.check.author ? ' / Proposal by ' + author(m.check.author) : ' / Project check'}
                            </small>
                          </>
                        )}
                        {m.check.proposal &&
                          visible.find((x) => x.id === m.check.proposal)?.patch?.check?.at === m.check.at && (
                            <button
                              disabled={cur.busy || feedbackBlocked}
                              className="secondary"
                              title="Prepare a draft with the latest results and diff. Clear any draft first."
                              onClick={() => {
                                reset();
                                setAccess('plan');
                                setReview(m.check.proposal);
                                D(
                                  '@' +
                                    m.check.author +
                                    ' Review the attached check results and your proposed diff. ' +
                                    (m.check.ok
                                      ? 'What still needs verification?'
                                      : 'Diagnose the failure and recommend the smallest correction.'),
                                );
                                input.current?.focus();
                              }}
                            >
                              Feedback to {author(m.check.author)}
                            </button>
                          )}
                      </div>
                    )}
                    {m.patch && (
                      <div className="changeCard">
                        <div>
                          <FileText />{' '}
                          <strong>
                            {m.patch.state === 'applied'
                              ? m.patch.automatic
                                ? 'Applied automatically'
                                : 'Applied'
                              : m.id === cur.draftId
                                ? 'Shared draft'
                                : m.patch.state === 'pending'
                                  ? 'Pending review'
                                  : 'Change history'}
                          </strong>
                        </div>
                        {developer && <ProposalVersion patch={m.patch} />}
                        {developer && <code>{m.patch.files.join(', ')}</code>}
                        {patchControls(m, developer ? 'all' : 'primary')}
                        {!developer && m.patch.check?.ok === false && <div className="warning">Checks failed</div>}
                        {!developer && (
                          <details>
                            <summary>Files and more options</summary>
                            <pre>{m.patch.files.join('\n')}</pre>
                            {patchControls(m, 'more')}
                          </details>
                        )}
                      </div>
                    )}
                    {m.suggestion && (
                      <button className="quiet" onClick={() => open('Save memory', { text: m.suggestion })}>
                        <Bookmark />
                        Review memory suggestion
                      </button>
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
                    {m.reconnected && <small>Reconnected. This request did not finish.</small>}
                    {m.error && !m.reconnected && <div className="warning">{accountMessage(m.error, m.execution !== 'Mac')}</div>}
                    {m.error && needsLogin(m.error) && profileId === 'default' && !state.rehearsal && m.execution !== 'Mac' && (
                      <Reconnect provider={m.by} resolved={m.reconnected} retry={!cur.busy && m.parent ? () => retryMessage(m) : undefined} />
                    )}
                    {m.error && labels[m.by] && m.parent && !cur.busy && (
                      <button className="retry failedReply" onClick={() => retryMessage(m)}>
                        <RefreshCw /> {m.reconnected ? 'Retry original request' : 'Retry in composer'}
                      </button>
                    )}
                  </div>
                </article>
                );
                const target = jump?.room === active ? jump?.message : undefined;
                return chatRows(visible, developer, target).map(({ index, end, label }) =>
                  label ? (
                    <details className="routineUpdates" key={'updates-' + visible[index].id}>
                      <summary>{label}</summary>
                      {visible.slice(index, end).map((message, offset) => renderMessage(message, index + offset))}
                    </details>
                  ) : renderMessage(visible[index], index)
                );
              }}
            </Transcript>
          )}
        </section>
        <div className="bottom">
            {!visible.length && (
              <div className="welcome">
                <h1>{cur.title === 'New chat' ? 'New chat' : cur.title}</h1>
                <div className="members" aria-label="Choose recipients">
                  <span>To</span>
                  {providers.map((id) => (
                    <button key={id} aria-pressed={targets.includes(id)} onClick={() => tag(id)}>
                      <Avatar id={id} />
                      {labels[id]}
                      {targets.includes(id) && <Check />}
                    </button>
                  ))}
                  <button className="everyone" onClick={() => tag('all')}>
                    {targets.length === 3 ? 'Clear' : 'All three'}
                  </button>
                </div>
              </div>
            )}

          <RunControls key={lastUser?.id} user={lastUser} busy={!!cur.busy} draft={draft} clear={()=>D(v=>v===draft?'':v)} hasFiles={!!files.length}
            prepare={text=>{if(draft||files.length)return toast('Save your draft first.');D(text);setAccess('plan');input.current?.focus()}}
            request={action} fail={fail} />
          <div
            className="composer"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              addFiles(Array.from(e.dataTransfer.files));
            }}
          >
            {shared && !blind && !independent && (
              <div className="quote">
                <FileText />
                Shared draft by {author(shared.by)} / {shared.patch.files.length} files
                <button className="quiet" onClick={openChanges}>
                  Manage
                </button>
              </div>
            )}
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
            {(independent || review) && (
              <div className="quote">
                {independent
                  ? 'Independent reply using history before the question'
                  : 'Proposal diff' +
                    (visible.find((m) => m.id === review)?.patch?.check ? ' and latest checks' : '') +
                    ' attached for review'}
                <IconButton
                  title="Remove"
                  click={() => {
                    setIndependent('');
                    setReview('');
                  }}
                >
                  <X />
                </IconButton>
              </div>
            )}
            {choices.length > 0 && (
              <div className="picker" role="listbox" aria-label="Suggestions">
                {choices.map((item, i) => (
                  <button
                    key={item}
                    role="option"
                    aria-selected={i === choice}
                    className={i === choice ? 'selected' : ''}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => complete(item)}
                  >
                    {item}
                    {i === choice && <kbd>Tab</kbd>}
                  </button>
                ))}
              </div>
            )}
            <textarea
              ref={input}
              rows={1}
              aria-label="Message"
              placeholder={
                cur.busy ? 'Ask a question or revise the task' : note ? 'Write a note' : activeTarget ? 'Message '+author(targets[0]) : 'Write a message'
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
                suggest(e.target.value, e.target.selectionStart);
              }}
              onBlur={() => T(false)}
              onClick={(e) => suggest(draft, e.currentTarget.selectionStart)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (choices.length) {
                  if (e.key === 'Tab' && !e.shiftKey) {
                    e.preventDefault();
                    complete(choices[choice] || choices[0]);
                    return;
                  }
                  if (['ArrowUp', 'ArrowDown'].includes(e.key)) {
                    e.preventDefault();
                    setChoice((choice + (e.key === 'ArrowUp' ? -1 : 1) + choices.length) % choices.length);
                    return;
                  }
                  if (e.key === 'Escape') {
                    T(false);
                    return;
                  }
                  if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) T(false);
                }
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
                <ComposeMenu
                  generate={generating ? undefined : () => {
                    N(false); T(false); O('parallel'); setDelegation(false);
                    D('/image ' + draft); input.current?.focus();
                  }}
                  attach={() => upload.current?.click()}
                  files={
                    project?.root
                      ? () =>
                          act(async () =>
                            open('Workspace files', await action('inventory', { blind, independent })),
                          )
                      : undefined
                  }
                  blind={blind}
                  history={() => H(!blind)}
                  note={note}
                  notes={() => {
                    N(!note);
                    T(false);
                  }}
                  models={() => settingsForm('Models')}
                  context={contextOptions}
                  inspect={() => act(async () => open('Context', await api('context', payload)))}
                  access={native && project?.workspaceKey ? () => open('Native workspace') : undefined}
                  once={!!once}
                />
                <IconButton
                  title="Mention someone"
                  click={() => {
                    N(false);
                    const text =
                      draft + (draft.endsWith('@') ? '' : draft && !draft.endsWith(' ') ? ' @' : '@');
                    D(text);
                    setCursor(text.length);
                    setChoice(0);
                    T(true);
                    input.current?.focus();
                  }}
                >
                  <AtSign />
                </IconButton>
                {note && (
                  <button className="quiet active" onClick={() => N(false)}>
                    Note <X />
                  </button>
                )}
                {blind && (
                  <button className="quiet active" onClick={() => H(false)}>
                    No history <X />
                  </button>
                )}
                {once && (
                  <button className="quiet active" onClick={() => settingsForm('Models')}>
                    Models
                  </button>
                )}
                <div className="sendOptions">
                  {generating ? <small>Image only</small> : project?.root && (
                    <select
                      aria-label="Workspace mode"
                      title="Keep this choice for this chat. Auto chooses a mode per message."
                      value={chosen}
                      onChange={(e) => {
                        void api('mode', {
                          room: active,
                          mode: e.target.value,
                          workspaceKey: project.workspaceKey,
                        })
                          .then(refresh)
                          .catch(fail);
                        localStorage.setItem(modeKey, e.target.value);
                        setSelectedMode({ key: modeKey, value: e.target.value });
                        setAccess('');
                        setDelegation(false);
                      }}
                    >
                      <option value="auto">
                        Auto
                        {targets.length && draft.trim()
                          ? routing
                            ? ' / Decide'
                            : ' / ' + modeNames[preview.access]
                          : ''}
                      </option>
                      <option value="discuss">Discuss</option>
                      <option value="plan">Plan</option>
                      {project.write && <option value="build">Build</option>}
                    </select>
                  )}
                  {(targets.length > 1 || canLead) && (
                    <select
                      aria-label="Reply mode"
                      value={flow || workflow}
                      onChange={(e) => O(e.target.value)}
                    >
                      {team && <option value="team">Build + review</option>}
                      {split && <option value="worktrees">Parallel worktrees</option>}
                      <option value="parallel">{targets.length === 1 ? 'Direct' : 'Independent'}</option>
                      {canLead && <option value="lead">Lead task</option>}
                      {canLead && targets.length > 1 && !routing && preview.access !== 'build' && (
                        <>
                          <option value="synthesis">Opinions + synthesis</option>
                          <option value="debate">Debate + synthesis</option>
                        </>
                      )}
                      {targets.length > 1 && <option value="sequential">Sequential</option>}
                    </select>
                  )}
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
                      disabled={state.rehearsal || sending || (!draft.trim() && !files.length)}
                      onClick={() => send()}
                    >
                      <ArrowUp />
                    </button>
                  )}
                </div>

            </div>
          </div>
          {checking === active && (
            <div className="checking">
              <i className="dot" />
              Running checks on a temporary copy...
            </div>
          )}
          <div className="hint">
            <span role="status">
              {project?.root?.startsWith('mac:')&&!mac?.online&&<b className="macAway">Mac offline. </b>}
              {note
                ? 'Saved as a note. No one will reply.'
                : generating && (!targets.length || targets.includes('claude'))
                  ? 'Tag ChatGPT or Gemini for an image.'
                : targets.length
                  ? workflow==='worktrees'?'Assign separate files to each writer. Review the combined draft before applying.': flow ? author(targets[0])+' leads / '+(flow==='lead'?'Plan, execute, summarize':'Independent first round')+' / extra calls' : (team && workflow === 'team' ? '' : activeTarget ? 'Continuing with ' : 'Reply from ') +
                    (workflow === 'team' && team
                      ? author(targets[0]) + ' leads, ' + targets.slice(1).map(author).join(' & ') + ' review'
                      : targets.map(author).join(', ')) +
                    (routing
                      ? ' / Auto checks intent first'
                      : preview.access === 'build'
                        ? preview.autoApply
                          ? project?.autoCheck
                            ? ' / Tests and build must pass'
                            : ' / Applies locally with undo'
                          : ' / Review before applying'
                        : '') +
                    (developer && targets.length === 1 ? ' / ' + modelLabel : '')
                  : draft || files.length
                    ? 'No recipient. This will be saved as a note.'
                    : visible.length?'Type @ to choose who replies.':'Choose a recipient above or type @.'}
            </span>
            {(cur.compact||developer)&&<button className="quiet" onClick={contextOptions}>{cur.compact?'Compacted':estimate.toLocaleString()+' tokens'}<ChevronDown/></button>}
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
          <div className="dialog" role="dialog" aria-label={dialogTitle}>
            <div className="dialoghead">
              <h2>{dialogTitle}</h2>
              <IconButton title="Close" click={close}>
                <X />
              </IconButton>
            </div>
            <div className="fields">
              {modal==='Workspace'&&project&&<>{profileId==='default'&&project.write&&<Schedule key={active+project.workspaceKey} room={cur} project={project} request={action}/>}<Workbench owner={profileId==='default'} key={active+project.workspaceKey} room={cur} project={project} request={action} attach={name=>{D(v=>v+' #'+name+' ');close();input.current?.focus()}}/></>}
              {modal === 'Project brief' && project&& <Brief key={active} project={project} request={action} select={select}/>}
              {modal === 'Work inbox' && <><AlertToggle profile={profileId}/><Inbox rooms={rooms} projects={projects} select={select} /></>}
              {modal === 'Chat backups' && <>{profileId==='default'&&<Transfer projects={state.projects} api={api} refresh={refresh} select={select}/>}<Backups api={api} refresh={refresh} /></>}
              {modal === 'Changes' && (
                <>
                  <div className="boardHead">
                    <strong>{project?.title}</strong>
                    {project?.write && (
                      <button
                        className="secondary"
                        disabled={cur.busy}
                        onClick={() => open('Run checks', { command: 'verify' })}
                      >
                        Check checkout
                      </button>
                    )}
                  </div>
                  <p>
                    {cur.draftId
                      ? 'Plan and Build include the shared draft. Further edits create a revision for approval.'
                      : 'Plan and Build use the latest files on disk.'}
                  </p>
                  {form.update && form.room === active && (
                    <div className="changeCard localUpdate">
                      <strong>Local Meetup update</strong>
                      {form.update.error ? <div className="warning">{form.update.error}</div> :
                        !form.update.changed.length ? <p>Running the saved checkout.</p> : (
                        <>
                          <p>{form.update.changed.length} changed files in {project?.root}</p>
                          <details>
                            <summary>Review files and diff</summary>
                            <pre>{form.update.changed.join('\n')}</pre>
                            <pre>{form.update.diff}</pre>
                          </details>
                          {form.update.blocked ? (
                            <div className="warning">Installer or dependency changes require npm run deploy from the checkout.</div>
                          ) : (
                            <>
                              <p>Tests and builds saved files, backs up the database and restarts all profiles.
                                Code runs with your Mac permissions. Excludes pending drafts and Git publication.</p>
                              <button className="primary"
                                disabled={working || sending || cur.busy || !!cur.draftId || outdated}
                                onClick={() => installUpdate(form.update)}>
                                {updateStep || 'Verify and restart'}
                              </button>
                              {cur.busy && <small>Wait for the current turn to finish.</small>}
                              <small>{outdated ? 'Close Changes to reload the updated app.' :
                                unsent ? 'Save your drafts before reloading. This tab will stay open.' :
                                'This tab reloads after a successful restart.'}</small>
                            </>
                          )}
                        </>
                      )}
                      {!updateStep && <button className="quiet" disabled={working} onClick={openChanges}>
                        <RefreshCw /> Refresh update
                      </button>}
                    </div>
                  )}
                  {!patches.length && <p>Changes made in this chat will appear here.</p>}
                  {patches.map((m) => {
                    const status = m.patch.state === 'pending' ? form.statuses?.[m.id] : undefined;
                    return (
                      <div className="changeCard" key={m.id}>
                        <div>
                          <strong>{author(m.by)}</strong> {m.patch.state}{' '}
                          {cur.draftId === m.id && ' / Shared draft'}
                          <time>{new Date(m.at).toLocaleString()}</time>
                        </div>
                        {developer && <ProposalVersion patch={m.patch} />}
                        <code>{m.patch.files.join(', ')}</code>
                        {status?.verified && (
                          <p>Tests and build passed on current source{developer && ' ' + status.snapshot.slice(0, 8)}.</p>
                        )}
                        {status?.unavailable && <div className="warning">Verification status unavailable.</div>}
                        {status && !status.unavailable && !status.verified && !status.conflict && !status.drifted && !status.needsCheck && (
                          <p>No combined pass on current source.</p>
                        )}
                        {status?.conflict && (
                          <div className="warning">{status.conflict} This draft needs revision.</div>
                        )}
                        {!status?.conflict && status?.drifted && (
                          <div className="warning">Source changed since the last check.</div>
                        )}
                        {!status?.conflict && !status?.drifted && status?.needsCheck && (
                          <div className="warning">
                            Run the combined tests and build on this draft before applying it.
                          </div>
                        )}
                        {patchControls(m)}
                      </div>
                    );
                  })}
                </>
              )}
              {modal === 'Tasks' && (
                <>
                  <div className="boardHead">
                    <div>
                      <strong>{project?.title}</strong>
                      <p>
                        {tasks.filter((t) => t.status === 'Done').length} of {tasks.length} done
                      </p>
                    </div>
                    <button
                      className="primary"
                      onClick={() => open('Task', { title: '', status: 'Planned', owner: '', detail: '' })}
                    >
                      <Plus />
                      New task
                    </button>
                  </div>
                  <p>
                    Shared across project chats. Assignments never start a turn. Select a task to edit it.
                  </p>
                  {tasks.length > 0 && (
                    <div className="boardList">
                      {tasks.map((task) => (
                        <button key={task.id} onClick={() => open('Task', task)}>
                          <div>
                            <small>
                              {task.id} / {ownerNames[task.owner]}
                            </small>
                            <strong>{task.title}</strong>
                            {task.detail && <p>{task.detail}</p>}
                          </div>
                          <span data-status={task.status}>{task.status}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
              {modal === 'Task' && (
                <>
                  {form.suggested && (
                    <p>Review the suggested update to {form.id}. Saving will replace its status and notes.</p>
                  )}
                  {field('title', 'Task title')}
                  <div className="pair">
                    <label className="field">
                      Owner
                      <select value={form.owner} onChange={(e) => editField('owner', e.target.value)}>
                        {Object.entries(ownerNames).map(([id, label]) => (
                          <option key={id} value={id}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field">
                      Status
                      <select value={form.status} onChange={(e) => editField('status', e.target.value)}>
                        {taskStates.map((status) => (
                          <option key={status}>{status}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                  {field('detail', 'Notes, blockers and review requests', 4)}
                </>
              )}
              {modal === 'Workspace files' && (
                <>
                  <p>
                    {form.files.length} eligible text files in {project?.title}. Plan and Build work on
                    copies. Select a path to reference it in your draft.
                  </p>
                  {field('query', 'Filter files')}
                  <div className="workspaceList">
                    {form.files
                      .filter((path: string) => path.toLowerCase().includes((form.query || '').toLowerCase()))
                      .map((path: string) => (
                        <button
                          className="row"
                          key={path}
                          disabled={!/^[\w./-]+$/.test(path) || !!independent}
                          onClick={() => {
                            D((draft ? draft.trimEnd() + ' ' : '') + '#' + path + ' ');
                            close();
                            input.current?.focus();
                          }}
                        >
                          <FileText />
                          {path}
                        </button>
                      ))}
                  </div>
                </>
              )}
              {modal === 'Message options' && (
                <>
                  {!cur.busy && lastUser && !lastUser.historical && lastUser.id === form.id &&
                    !visible.slice(visible.indexOf(lastUser)).some(x => x.by === 'tool' || x.patch) && (
                    <button className="row" onClick={() => editLastMessage(lastUser)}>
                      <Pencil /> Edit and replace last turn
                    </button>
                  )}
                  {!cur.busy && labels[form.by] && form.parent && visible.some(m => m.id === form.parent) && (
                    <button className="row" onClick={() => retryMessage(form)}>
                      <RefreshCw /> Retry in composer
                    </button>
                  )}
                  <button className="row" disabled={cur.busy} onClick={() => quick('pin', { id: form.id })}>
                    <Bookmark />
                    {form.pinned ? 'Unpin' : 'Pin verbatim'}
                  </button>
                  <button
                    className="row"
                    disabled={cur.busy}
                    onClick={() => act(async () => select((await action('branch', { id: form.id })).id))}
                  >
                    <CornerDownRight />
                    Branch from here
                  </button>
                  {(form.by === 'user' || form.parent) && (
                    <button className="row" onClick={() => opinion(form)}>
                      <UsersRound />
                      Ask independently
                    </button>
                  )}
                  <button className="row" onClick={() => decision(form)}>
                    <BookOpen />
                    Record a decision
                  </button>
                  <button
                    className="row"
                    onClick={() => open('Save memory', { text: form.text, project: !!project })}
                  >
                    <Brain />
                    Save to memory
                  </button>
                  {cur.parentRoom && (
                    <button className="row" onClick={() => open('Return to parent', { text: form.text })}>
                      Send a note to parent chat
                    </button>
                  )}
                </>
              )}
              {modal === 'Second opinion' && (
                <>
                  <p>
                    The new participant gets the context before this question and the original files. Later
                    replies are excluded. Edit the question before sending.
                  </p>
                  <div className="tabs">
                    {providers.map((id) => (
                      <button
                        key={id}
                        className={form.provider === id ? 'selected' : ''}
                        onClick={() => editField('provider', id)}
                      >
                        {author(id)}
                      </button>
                    ))}
                  </div>
                  {field('text', 'Question', 6)}
                </>
              )}
              {modal === 'Conversation' && (
                <>
                  <p>
                    About {estimate.toLocaleString()} text tokens before session reuse. Image, client and tool
                    costs vary. The budget is an estimate, not a provider limit.
                  </p>
                  <progress max={form.budget || 70000} value={estimate} />
                  {field('budget', 'Context budget in tokens (8,000 to 85,000)', 0, '70000', 'number')}
                  <label className="toggle">
                    <input
                      type="checkbox"
                      checked={form.continueLast}
                      onChange={(e) => editField('continueLast', e.target.checked)}
                    />
                    Continue with the last individual
                  </label>
                  <label className="toggle">
                    <input
                      type="checkbox"
                      checked={form.autoCompact}
                      onChange={(e) => editField('autoCompact', e.target.checked)}
                    />
                    Compact older text locally at about 80% of budget
                  </label>
                  <p>
                    Local excerpts can miss details. Pins and recent messages stay intact. Older files stay in
                    the original chat.
                  </p>
                  {cur.compact && (
                    <details>
                      <summary>Current summary</summary>
                      <pre>{cur.compact.text}</pre>
                      <button className="secondary" onClick={() => quick('summary', { clear: true })}>
                        Restore full history
                      </button>
                    </details>
                  )}
                  <button className="secondary" disabled={working || cur.busy} onClick={() => compact()}>
                    Compact now
                  </button>
                  <label className="toggle">
                    <input
                      type="checkbox"
                      checked={form.persistent}
                      onChange={(e) => editField('persistent', e.target.checked)}
                    />
                    Reuse provider sessions for discussion
                  </label>
                  <p>
                    Each CLI may retain history outside Meetup. New models, changed context, branches and
                    blind questions start fresh.
                  </p>
                  {project?.root && <label className="toggle">
                    <input type="checkbox" checked={!!form.devSessions} onChange={e=>editField('devSessions',e.target.checked)}/>
                    Resume single-participant Plan and Build sessions when files and permissions still match. CLI history may remain on the execution device.
                  </label>}
                  {(form.persistent || form.devSessions) && (
                    <label className="toggle">
                      <input
                        type="checkbox"
                        checked={!!form.reset}
                        onChange={(e) => editField('reset', e.target.checked)}
                      />
                      Start fresh sessions on save
                    </label>
                  )}
                  {cur.parentRoom && (
                    <button className="secondary" onClick={() => select(cur.parentRoom!)}>
                      Open parent chat
                    </button>
                  )}
                  {project?.root && (
                    <>
                      <button
                        className="secondary"
                        onClick={() => act(async () => open('Git review', await action('gitReview')))}
                      >
                        Preview tracked Git changes
                      </button>
                      {project.root.startsWith('mac:') && (
                        <MacGit key={JSON.stringify([active, project.id, project.workspaceKey])}
                          disabled={!!(working || sending || cur.busy || !mac?.online || mac.maintenance || mac.incompatible)}
                          revision={mac?.health?.revision} dirty={mac?.health?.dirty}
                          request={(op, args) => action(op, { ...args, project: project.id, workspaceKey: project.workspaceKey })} />
                      )}
                      {project.write && (
                        <button
                          className="secondary"
                          onClick={() => open('Run checks', { command: 'verify' })}
                        >
                          Run project checks
                        </button>
                      )}
                    </>
                  )}
                </>
              )}
              {modal === 'Compact history' && (
                <>
                  <p>
                    Edit these local excerpts or ask a participant to summarise older text. Model summaries
                    use your quota. The original chat remains available.
                  </p>
                  <div className="tabs">
                    {providers.map((id) => (
                      <button key={id} disabled={working} onClick={() => compact(id)}>
                        {author(id)}
                      </button>
                    ))}
                  </div>
                  {field('text', 'Summary', 12)}
                </>
              )}
              {modal === 'Decisions' && (
                <>
                  <button className="secondary" onClick={() => decision()}>
                    New decision
                  </button>
                  {[
                    ...(project?.decisions || []).map((d: Obj) => ({ ...d, project: true })),
                    ...(cur.decisions || []),
                  ].map((d: Obj) => (
                    <button
                      key={d.id}
                      className="row entry"
                      onClick={() => open('Decision', { text: d.text, decision: d.id, project: !!d.project })}
                    >
                      <small>{d.project ? 'Project' : 'Chat'}</small>
                      {d.text}
                    </button>
                  ))}
                  <p>Only approved entries are included in future prompts. Click a decision to edit it.</p>
                </>
              )}
              {['Decision', 'Save memory', 'Return to parent'].includes(modal) && (
                <>
                  {field(
                    'text',
                    modal === 'Decision'
                      ? 'Decision and rationale'
                      : modal === 'Save memory'
                        ? 'Memory to share'
                        : 'Note for the parent conversation',
                    8,
                  )}
                  {project && modal !== 'Return to parent' && !form.decision && (
                    <label className="toggle">
                      <input
                        type="checkbox"
                        checked={!!form.project}
                        onChange={(e) => editField('project', e.target.checked)}
                      />
                      Project only (otherwise {modal === 'Decision' ? 'this chat' : 'all chats'})
                    </label>
                  )}
                </>
              )}
              {modal === 'Native workspace' && (
                <>
                  <h3>
                    {preview.access === 'plan' ? 'Inspect' : preview.autoApply ? 'Edit' : 'Propose edits to'}{' '}
                    {project?.title}
                  </h3>
                  <p>
                    {targets.map(author).join(', ')} will receive a temporary copy of eligible project text
                    files. This can share source and sensitive content with providers. Only use a trusted
                    folder.
                  </p>
                  <p>
                    Native tools run under each client's restrictions. A copy is not a virtual machine. Codex
                    can run sandboxed commands.{' '}
                    {preview.autoApply
                      ? project?.autoCheck
                        ? 'Meetup checks the draft before applying eligible edits.'
                        : 'Meetup will checkpoint and apply eligible changes locally.'
                      : 'Original file edits require a separate review.'}
                  </p>
                  {targets.includes('gemini') && (
                    <p>
                      If a command is denied before any detected edits, Gemini can retry once using file
                      tools. This can use additional quota.
                    </p>
                  )}
                  <details>
                    <summary>Access for this turn</summary>
                    {targets.map((id) => (
                      <p key={id}>
                        <strong>{author(id)}</strong> {capabilities(id, preview.access, delegation)}
                      </p>
                    ))}
                  </details>
                  {!project?.root?.startsWith('mac:') && targets.some((id) => id !== 'gemini') && (
                    <>
                      <label className="toggle">
                        <input
                          type="checkbox"
                          checked={delegation}
                          onChange={(e) => setDelegation(e.target.checked)}
                        />
                        Allow native subagents for this task where supported
                      </label>
                      <p>Subagents may use additional quota. This permission ends after this message.</p>
                    </>
                  )}
                </>
              )}
              {modal === 'Review changes' && (
                <>
                  <p>
                    {form.reverse
                      ? 'Restore prior contents and remove files created by this patch?'
                      : 'Apply these changes to the original project?'}{' '}
                    Meetup checks every affected file against the checkpoint.
                  </p>
                  {form.verified && (
                    <p>Tests and build passed on current source{developer && ' ' + form.snapshot.slice(0, 8)}.</p>
                  )}
                  {!form.reverse && !form.verified && !form.conflict && !form.needsCheck && !form.drifted && (
                    <p>No combined pass on current source.</p>
                  )}
                  {form.conflict && (
                    <div className="warning">
                      {form.conflict}{' '}
                      {form.reverse
                        ? 'This change cannot be undone automatically.'
                        : 'This draft needs revision before it can be applied.'}
                    </div>
                  )}
                  {!form.conflict && (form.needsCheck || form.drifted) && (
                    <div className="warning">
                      {form.drifted
                        ? 'Source changed since the last check.'
                        : 'Run the combined tests and build on this draft before applying it.'}{' '}
                      <button
                        disabled={working || cur.busy}
                        onClick={() => open('Run checks', { id: form.id, applied: form.reverse, command: 'verify' })}
                      >
                        Run checks
                      </button>
                    </div>
                  )}
                  <pre>{form.diff}</pre>
                  {installed && form.verified && form.update && !form.reverse && (
                    <UpdateShortcut pending preview={form.update}
                      disabled={!!(working || sending || cur.busy || outdated || form.conflict || form.needsCheck)}
                      install={update => installUpdate(update, form.id)} />
                  )}
                </>
              )}
              {modal === 'Git review' && (
                <>
                  <p>
                    Review this tracked diff before sharing it. Check for credentials. It will be attached to
                    your draft.
                  </p>
                  <pre>{form.text}</pre>
                </>
              )}
              {modal === 'Run checks' && (
                <>
                  <p>
                    Run trusted code in a disposable copy of {project?.title}
                    {form.id
                      ? form.applied
                        ? ' with the applied edits verified against the checkpoint'
                        : ' with this proposal applied'
                      : ''}
                    . Node checks copy installed packages without downloading any. Node tests can use one
                    assigned localhost port. Other network access is blocked. Output is added to this chat and
                    can reach participants.
                  </p>
                  <select
                    aria-label="Test command"
                    value={form.command}
                    onChange={(e) => editField('command', e.target.value)}
                  >
                    <option value="verify">npm test + npm run build</option>
                    <option value="build">npm run build</option>
                    <option value="node">node --test</option>
                    <option value="npm">npm test --offline</option>
                    <option value="python">python3 -m unittest discover</option>
                  </select>
                </>
              )}
              {modal === 'Project' && (
                <>
                  {field('title', 'Project name', 0, 'Project name')}
                  <WorkspacePicker mac={mac} root={form.root} choose={root =>
                    V(v => ({ ...v, root, console:false, milestones:'', permission:'read', autoCheck:false, autoRepair:false,
                      connections:(v.connections || []).filter((id:string) => id !== 'mac-freecad') }))} />
                  {!macProject && field('root', lan ? 'Homeserver folder' : 'Local folder', 0, '/Users/.../project')}
                  <ProjectAccess owner={profileId === 'default'}
                    moving={!!form.id && projects.find(p => p.id === form.id)?.root !== (form.root || '').trim()}
                    form={form} editField={editField} permissions={permissions} macProject={!!macProject} macFolder={macFolder} />
{field('github', 'GitHub repository', 0, 'https://github.com/...')}
                  {field('notion', 'Notion page', 0, 'https://app.notion.com/...')}
                  {projectConnections.length > 0 && (
                    <>
                      <h3>Project connections</h3>
                      <p>Allow requests from these participants. Each action still needs your approval.</p>
                      {providers.map((id) => (
                        <label className="toggle" key={id}>
                          <input
                            type="checkbox"
                            checked={(form.mcpParticipants || providers).includes(id)}
                            onChange={(e) =>
                              editField(
                                'mcpParticipants',
                                e.target.checked
                                  ? [...(form.mcpParticipants || []), id]
                                  : (form.mcpParticipants || providers).filter((x: string) => x !== id),
                              )
                            }
                          />
                          {author(id)}
                        </label>
                      ))}
                      {projectConnections.map((c) => (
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
                  <Evidence request={action} fail={fail} />
                </>
              )}
              {modal === 'Profile & memory' && (
                <>
                  <p>
                    All participants receive your approved profile and shared memory. Original exports stay on
                    this Mac unless you explicitly share them.
                  </p>
                  <LanAccount id={profileId} />
                  {field('name', 'Your name')}
                  <label className="toggle">
                    <input type="checkbox" checked={!!form.developerMode}
                      onChange={e => editField('developerMode', e.target.checked)} />
                    Developer mode
                  </label>
                  <small>Show activity, file names, model details and full check logs in chat.
                    When off, routine updates are grouped. Warnings and approvals stay visible.</small>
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
                          note: true,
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
                <ModelSettings owner={profileId==='default'&&!state.rehearsal} key={JSON.stringify([active,project?.workspaceKey])} form={form} V={V}
                  settings={settings} request={action} device={project?.root?.startsWith('mac:')?'mac':'server'} />
              )}
              {modal === 'Connections' && (
                <>
                  {mac && <MacStatus mac={mac} working={working} unpair={() =>
                    act(async () => { await api('revokeMac',{confirm:true}); })} />}
                  {state.google && <GoogleDocs status={state.google} working={working}
                    connect={() => act(async () => {
                      const result = await api('connectGoogle');
                      editField('urlToOpen', result.url);
                    })} />}
                  {!state.rehearsal && <ProviderHealth recent={state.accounts} owner={profileId==='default'} check={()=>api('providerHealth')}/>}
                {!state.rehearsal && project?.root?.startsWith('mac:') && <ProviderHealth recent={state.macAccounts} device="Mac" check={()=>action('providerHealth',{device:'mac'})}/>}
                  <p>
                    Add a trusted MCP server. On a server installation the endpoint must also be approved on the host. Select it inside a project to expose its tools. Settings and tokens are stored unencrypted on the Meetup host.
                  </p>
                  {connections.map((c) => (
                    <div className="row" key={c.id}>
                      <Plug />
                      {c.name} <small>{c.source && c.source + ' - '}{c.count} tools</small>
                      <div className="grow" />
                      {c.notice && <small className="warning">{c.notice}</small>}
                      {!c.google && <button type="button" disabled={working} onClick={() => act(async () => {
                        if (!window.confirm('Reconnect ' + c.name + '? This contacts its server or starts its configured command on the host.')) return;
                        const result = await api('reconnect', { id: c.id, confirm: true });
                        editField('urlToOpen', result.url || '');
                        if (!result.url) toast('Reconnected');
                      })}>Reconnect</button>}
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
                  {form.urlToOpen && !(state.google?.connected && form.urlToOpen.startsWith('https://accounts.google.com/')) && (
                    <a href={form.urlToOpen} target="_blank" rel="noreferrer">
                      Complete sign-in in a new tab
                    </a>
                  )}
                  {profileId === 'default' && location.protocol !== 'https:' && (
                    <>
                      <h3>Link existing servers</h3>
                      <p>
                        Scan Codex and user settings from Claude Code and Claude Desktop.
                        Scanning does not start servers. Linked settings stay at the source.
                        You may need to sign in again.
                      </p>
                      <button disabled={working} onClick={() => act(async () => {
                        V(await api('scanMcp'));
                      })}>
                        {form.groups ? 'Scan again' : 'Scan Codex and Claude'}
                      </button>
                      {!form.selected && form.groups?.map((group: Obj) => (
                        <section className="mcp-source" key={group.source}>
                          <strong>{group.source}</strong>
                          {group.error ? <p>{group.error}</p> : !group.servers.length &&
                            <p>No enabled servers found.</p>}
                          {group.servers.map((item: Obj) => (
                            <div key={item.name}>
                              <span>{item.name}<small>{item.error || item.target}</small></span>
                              {!item.error && <button disabled={working} onClick={() => V({
                                groups: form.groups, selected: item,
                                name: item.name.replace(/[^a-z0-9_-]/gi, '-').slice(0, 33),
                              })}>Review</button>}
                            </div>
                          ))}
                        </section>
                      ))}
                      {form.selected && (
                        <>
                          <button disabled={working} onClick={() => V({ groups: form.groups })}>
                            Back to servers
                          </button>
                          <strong>{form.selected.source} / {form.selected.name}</strong>
                          <p>{form.selected.target}. {form.selected.local
                            ? 'Connecting runs the configured command as your Mac user. Check the executable and arguments in the source first.'
                            : 'Connecting contacts this endpoint with its configured headers.'}
                            {' '}Only connect trusted servers. Select projects separately after connecting.
                          </p>
                          {field('name', 'Unique name in Meetup')}
                          <button className="primary" disabled={working || !form.name}
                            onClick={() => act(async () => {
                              const item = form.selected;
                              const res = await api('importMcp', {
                                name: form.name, source: item.source, server: item.name,
                                revision: item.revision, confirm: true,
                              });
                              V({ groups: form.groups, urlToOpen: res.url });
                              if (!res.url) toast('Connected. Enable this server in Project settings.');
                            })}>
                            {form.selected.local ? 'Run and connect' : 'Connect server'}
                          </button>
                        </>
                      )}
                    </>
                  )}
                  <h3>Add a server</h3>
                  <div className="tabs">
                    {(location.protocol === 'https:' ? ['Notion', 'GitHub', 'HTTP'] : ['Notion', 'GitHub', 'HTTP', 'Local']).map((k) => (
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
                </>
              )}
              {modal === 'Context' && form.history && <pre>{form.prompt}</pre>}
              {modal === 'Context' && !form.history && (
                <>
                  <p>
                    {form.targets.length
                      ? 'Preview for ' + author(form.targets[0])
                      : 'No recipients. Sample context for ChatGPT.'}{' '}
                    {form.resumed ? 'Resuming a client session. Earlier context stays with the client. ' : ''}{' '}
                    Models receive images separately. CLI settings may add further instructions.
                  </p>
                  {form.routing && (
                    <details>
                      <summary>
                        Auto will ask {author(form.targets[0])} to choose a mode. Final context may change.
                      </summary>
                      <pre>{form.routing}</pre>
                    </details>
                  )}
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
                  {form.consoleKey&&<p>Run on a disposable copy including the current draft. Output goes to chat. No network or write-back.</p>}
                  {form.historyRequest && <>
                    <p>Search for {String(form.request.args.q || 'recent messages')}. Choose another project only when you want to share its history here. Approval saves up to 10 excerpts in this chat for future participants.</p>
                    <select aria-label="Source project" value={form.source} disabled={working}
                      onChange={e => {
                        const source = e.target.value;
                        V({ ...form, source, diff: '', revision: '' });
                        act(async () => {
                          const data = await api('tool', { room: active, id: form.id, source });
                          V({ ...form, ...data });
                        });
                      }}>
                      <option disabled value="">Select a project</option>
                      {projects.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
                    </select>
                  </>}
                  <pre>{form.diff ?? JSON.stringify(form.request.args, null, 2)}</pre>
                </>
              )}
            </div>
            <div className="buttons">
              <button className="secondary" onClick={close}>
                {['Chat backups', 'Connections', 'Context', 'Tasks', 'Workspace files', 'Changes'].includes(modal)
                  ? 'Close'
                  : 'Cancel'}
              </button>
              {![
                'Workspace','Project brief','Work inbox','Chat backups',
                'Context',
                'Connections',
                'Decisions',
                'Message options',
                'Tasks',
                'Workspace files',
                'Changes',
              ].includes(modal) && (
                <button
                  className="primary"
                  disabled={
                    working ||
                    (modal === 'Review action' && form.historyRequest && !form.revision) ||
                    (modal === 'Review changes' && (form.needsCheck || form.conflict))
                  }
                  onClick={() =>
                    act(async () => {
                      if (modal === 'Task') {
                        await action('task', { project: project?.id, task: form });
                        open('Tasks');
                        return;
                      }
                      if (modal === 'Conversation') await action('preferences', form);
                      else if (modal === 'Compact history') await action('summary', form);
                      else if (modal === 'Decision') await action('decision', form);
                      else if (modal === 'Save memory') await action('memory', form);
                      else if (modal === 'Return to parent') select((await action('return', form)).id);
                      else if (modal === 'Second opinion') {
                        reset();
                        setAccess('auto');
                        setIndependent(form.id);
                        F(form.files);
                        D('@' + form.provider + ' ' + form.text);
                        close();
                        input.current?.focus();
                        return;
                      } else if (modal === 'Native workspace') {
                        close();
                        await send({ ...payload, nativeConfirmed: true });
                        return;
                      } else if (modal === 'Review changes') {
                        try {
                          await action('patch', { id: form.id, confirm: true, reverse: form.reverse });
                        } catch (e) {
                          open('Review changes', { id: form.id, ...(await action('patch', { id: form.id })) });
                          throw e;
                        }
                      } else if (modal === 'Run checks') {
                        close();
                        setChecking(active);
                        follow.current = true;
                        try {
                          await action('check', form);
                        } finally {
                          setChecking('');
                        }
                        return;
                      } else if (modal === 'Git review') {
                        F([...files, form]);
                        close();
                        input.current?.focus();
                        return;
                      } else if (modal === 'Project') {
                        const p = await api('project', {
                          project: form,
                          confirmFolder: form.root?.trim() || '',
                        });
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
                          source: form.source,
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
                    : modal === 'Native workspace'
                        ? 'Start ' + preview.access
                        : modal === 'Review changes'
                          ? form.reverse
                            ? 'Undo changes'
                            : 'Apply changes'
                          : modal === 'Decision'
                            ? 'Approve decision'
                            : modal === 'Second opinion'
                              ? 'Prepare draft'
                              : modal === 'Run checks'
                                ? 'Run checks'
                                : modal === 'Return to parent'
                                  ? 'Post note'
                                  : modal === 'Git review'
                                    ? 'Attach diff'
                                    : modal === 'Compact history'
                                      ? 'Use summary'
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
createRoot(document.getElementById('root')!).render(<Meetup />);
