import React, { useRef, useState, useEffect, useId } from 'react';
import {
  Settings2,
  Plug,
  Archive,
  UsersRound,
  BookOpen,
  Brain,
  Plus,
  FileText,
  Layers3,
  TextSearch,
  FolderOpen,
  MoreHorizontal,
  ListChecks,
  ShieldCheck,
  MessageSquare,
  Paperclip,
  ImagePlus,
} from 'lucide-react';
import { Avatar } from './chat-ui';

type Action = () => void;
type Props = {
  label: string;
  trigger: React.ReactNode;
  children: React.ReactNode;
  placement?: string;
  active?: boolean;
};
function Menu({ label, trigger, children, placement = '', active }: Props) {
  const [open, set] = useState(false),
    id = useId();
  const wrap = useRef<HTMLDivElement>(null),
    toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const dismiss = (e: Event) => {
      if (!wrap.current?.contains(e.target as Node)) set(false);
    };
    const keys = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        set(false);
        toggle.current?.focus();
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const items = Array.from(
          wrap.current?.querySelectorAll<HTMLButtonElement>('.flyout button:not(:disabled)') || [],
        );
        if (!items.length) return;
        e.preventDefault();
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        const next = e.key === 'ArrowDown' ? index + 1 : index <= 0 ? items.length - 1 : index - 1;
        items[next % items.length].focus();
      }
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    document.addEventListener('keydown', keys);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
      document.removeEventListener('keydown', keys);
    };
  }, [open]);
  return (
    <div ref={wrap} className={'menu ' + placement}>
      <button
        ref={toggle}
        className={'menuToggle' + (open || active ? ' active' : '')}
        title={label}
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => set(!open)}
      >
        {trigger}
      </button>
      {open && (
        <div
          className="flyout"
          id={id}
          role="group"
          aria-label={label}
          onClick={(e) => {
            if ((e.target as Element).closest('button')) set(false);
          }}
        >
          {children}
        </div>
      )}
    </div>
  );
}
type Open = (title: string) => void;
export function AccountMenu({
  owner,
  name,
  open,
  settings,
  switchUser,
  busy,
  connected,
}: {
  owner: boolean;
  name: string;
  open: Open;
  settings: Open;
  switchUser: Action;
  busy: boolean;
  connected: boolean;
}) {
  return (
    <Menu
      placement="accountMenu above"
      label={'Settings for ' + name}
      trigger={
        <>
          <Avatar id="user" name={name} />
          <span>
            {name}
            {!connected && <small>Reconnecting...</small>}
          </span>
          <Settings2 />
        </>
      }
    >
      <button onClick={() => settings('General')}><Settings2/>General</button>
      <button onClick={() => settings('Profile & memory')}>
        <Brain />
        Profile & memory
      </button>
      <button onClick={() => settings('Instructions')}>
        <BookOpen />
        Instructions
      </button>
      <button onClick={() => settings('Models')}>
        <Settings2 />
        Models
      </button>
      <button onClick={() => open('Connections')}>
        <Plug />
        Connections
      </button>
      <button onClick={() => open('Chat backups')}>
        <Archive />
        {owner ? 'Import & backups' : 'Chat backups'}
      </button>
      <hr />
      <button disabled={busy} onClick={switchUser}>
        <UsersRound />
        Switch profile
      </button>
    </Menu>
  );
}
export function ChatMenu({
  open,
  project,
  edit,
  tasks,
  changes,
  chat,
  access,
  workspace,
}: {
  open: Open;
  project: boolean;
  edit: Action;
  tasks: number;
  changes: Action;
  chat: Action;
  access: string;
  workspace: boolean;
}) {
  return (
    <Menu placement="alignRight" label="Chat and project options" trigger={<MoreHorizontal />}>
      <button onClick={chat}>
        <MessageSquare />
        Chat settings
      </button>
      <button onClick={() => open('Decisions')}>
        <BookOpen />
        Decisions
      </button>
      {project && (
        <>
          <hr />
          <button onClick={() => open('Project brief')}>
            <FileText />
            Project brief
          </button>
          <button onClick={() => open('Tasks')}>
            <ListChecks />
            Tasks{tasks > 0 && <small>{tasks}</small>}
          </button>
          {workspace && (
            <button onClick={changes}>
              <FolderOpen />
              Changes
            </button>
          )}
          <button onClick={edit}>
            <Settings2 />
            Project settings
          </button>
          {access && <small className="menuText">{access}</small>}
        </>
      )}
    </Menu>
  );
}
export function ComposeMenu({
  generate,
  attach,
  files,
  blind,
  history,
  note,
  notes,
  models,
  context,
  inspect,
  access,
  once,
}: {
  generate?: Action;
  attach: Action;
  files?: Action;
  blind: boolean;
  history: Action;
  note: boolean;
  notes: Action;
  models: Action;
  context: Action;
  inspect: Action;
  access?: Action;
  once: boolean;
}) {
  return (
    <Menu
      placement="above"
      label="Attachments and message options"
      trigger={<Plus />}
      active={blind || note || once}
    >
      {generate && <button onClick={generate}><ImagePlus />Generate image</button>}
      <button onClick={attach}>
        <Paperclip />
        Attach files
      </button>
      {files && (
        <button onClick={files}>
          <FolderOpen />
          Project files
        </button>
      )}
      <button onClick={notes}>
        <FileText />
        {note ? 'Switch to chat' : 'Write a silent note'}
      </button>
      <hr />
      <button onClick={models}>
        <Settings2 />
        Models{once && <small>Once</small>}
      </button>
      {access && (
        <button onClick={access}>
          <ShieldCheck />
          Access & subagents
        </button>
      )}
      <button onClick={history}>
        <Layers3 />
        {blind ? 'Include history' : 'Skip history once'}
      </button>
      <button onClick={context}>
        <MessageSquare />
        History & context
      </button>
      <button onClick={inspect}>
        <TextSearch />
        Inspect context
      </button>
    </Menu>
  );
}
