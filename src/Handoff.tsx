import React, { useState } from 'react';
type Obj = Record<string, any>;
export function Handoff({ request }: { request: (op: string, b?: Obj) => Promise<any> }) {
  const [note, show] = useState<Obj>(),
    [error, fail] = useState(''),
    [busy, lock] = useState(false);
  async function load(confirm = false) {
    lock(true);
    fail('');
    try {
      show(await request('handoff', { confirm, revision: note?.revision }));
    } catch (e) {
      fail((e as Error).message);
      show(undefined);
    } finally {
      lock(false);
    }
  }
  return (
    <details>
      <summary>Latest run handoff</summary>
      <p>Generate a record from saved checks and review outcomes. Inspect it before sharing.</p>
      <button disabled={busy} className="secondary" onClick={() => load()}>
        Prepare handoff
      </button>
      {error && <p role="alert">{error}</p>}
      {note && (
        <>
          <pre>{note.content}</pre>
          <button
            className="secondary"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(note.content);
                fail('Copied');
              } catch {
                fail('Select the record to copy it manually.');
              }
            }}
          >
            Copy record
          </button>
          {note.sent ? (
            <p>{note.sent}</p>
          ) : note.page ? (
            <>
              <p>Destination page {note.page}</p>
              <button className="primary" disabled={busy} onClick={() => load(true)}>
                Append to Notion
              </button>
            </>
          ) : (
            <p>
              Copy this record manually. Publishing requires a run from the current workspace, a project page
              and a connected Notion account.
            </p>
          )}
        </>
      )}
    </details>
  );
}
