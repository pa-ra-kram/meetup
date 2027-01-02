import React from 'react';
import Markdown from 'react-markdown';
import gfm from 'remark-gfm';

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
