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

export const Markup = React.memo(function Markup({ text }: { text: string }) {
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
