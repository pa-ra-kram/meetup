import React from 'react';
import Markdown from 'react-markdown';
import gfm from 'remark-gfm';
import { Avatar } from './chat-ui';
import { labels } from './Recipients';

// Keep the message tree stable while typing. Include every input to message
// actions, but only the empty/nonempty composer flag for the feedback button.
type Props = {
  room: object;
  state: object;
  jump?: object;
  working: boolean;
  blocked: boolean;
  children: () => React.ReactNode;
};

export function Transcript({ room, state, jump, working, blocked, children }: Props) {
  return React.useMemo(
    () => <div className="messages">{children()}</div>,
    [room, state, jump, working, blocked],
  );
}

type Reply = { id: string; status?: string; error?: string };
type Replies = Map<string, Reply>;

// Team runs can have several rounds. Keep each participant's latest entry
// under its own prompt, even if later messages quote the original question.
export function indexReplies(messages: Record<string, any>[]) {
  const prompts = new Map<string, Replies>();
  for (const { id, parent, by, status, error, role } of messages) {
    if (role === 'integration' || !parent || !Object.hasOwn(labels, by) || !id) continue;
    let replies = prompts.get(parent);
    if (!replies) {
      replies = new Map();
      prompts.set(parent, replies);
    }
    if (role !== 'challenge' || !replies.has(by)) replies.set(by, { id, status, error });
  }
  return prompts;
}

function replyStatus(reply: Reply | undefined, resolved: ReadonlySet<string>) {
  if (!reply) return 'unavailable';
  if (reply.error && resolved.has(reply.id)) return 'resolved';
  if (reply.status === 'stopped') return 'stopped';
  if (reply.status === 'failed' || reply.error) return 'failed';
  if (reply.status === 'pending') return 'queued';
  if (reply.status === 'running') return 'responding';
  return '';
}

export function ReplyLinks({ targets, replies, resolved, jump, after }: {
  targets?: string[];
  after?: string;
  replies?: Replies;
  resolved: ReadonlySet<string>;
  jump: (id: string) => void;
}) {
  if (after && (!replies || replies.size < 2)) return null;
  const names = targets ?? [...(replies?.keys() ?? [])].filter(id => id !== after);
  return (
    <div className={after ? 'replyLinks related' : 'replyLinks'} role="group" aria-label={after ? 'Other replies' : 'Replies'}>
      {names.map(id => {
        const reply = replies?.get(id);
        const status = replyStatus(reply, resolved);
        const name = labels[id] || id;
        const content = <><Avatar id={id}/>{name}{status && ' ' + status}</>;
        if (!reply) return <span key={id}>{content}</span>;
        return (
          <a key={id} href={'#message-' + reply.id} className={status || undefined}
            aria-label={'Jump to ' + name + ' reply' + (status ? ', ' + status : '')}
            onClick={event => {
              event.preventDefault();
              jump(reply.id);
            }}>
            {content}
          </a>
        );
      })}
    </div>
  );
}

function CodeBlock({children}:{children?:React.ReactNode}) {
  const [label,set]=React.useState('Copy code');
  const timer=React.useRef<number>(undefined);
  React.useEffect(()=>()=>clearTimeout(timer.current),[]);
  const code=React.isValidElement<{className?:string;children?:string}>(children)?children.props:null;
  const language=code?.className?.match(/language-(\S+)/)?.[1] || 'Code';
  async function copy(){
    try {
      await navigator.clipboard.writeText(String(code?.children ?? '').replace(/\n$/,''));
      set('Copied');
    } catch { set('Copy failed'); }
    clearTimeout(timer.current);
    timer.current=window.setTimeout(()=>set('Copy code'),1800);
  }
  return <div className="codeBlock">
    <div><span>{language}</span><button type="button" onClick={copy}>{label}</button></div>
    <pre>{children}</pre>
  </div>;
}
export const Markup = React.memo(function Markup({ text }: { text: string }) {
  return (
    <Markdown
      remarkPlugins={[gfm]}
      components={{
        pre: CodeBlock,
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
});

export function Picture({ name, src }: { name: string; src: string }) {
  const dialog = React.useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        className="picturePreview"
        title={'Enlarge ' + name}
        onClick={() => dialog.current?.showModal()}
      >
        <img loading="lazy" className="attachment" alt={name} src={src} />
      </button>
      <dialog className="pictureDialog" ref={dialog} aria-label={name}>
        <div>
          <a href={src} download={name}>
            Download
          </a>
          <button onClick={() => dialog.current?.close()}>Close</button>
        </div>
        <img loading="lazy" alt={name} src={src} />
      </dialog>
    </>
  );
}
