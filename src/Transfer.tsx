import { readExport } from '../export-reader.mjs';
import React, { useState } from 'react';
type Obj = Record<string, any>;
export function Transfer({
  projects,
  api,
  refresh,
  select,
}: {
  projects: Obj[];
  api: (op: string, b: Obj) => Promise<any>;
  refresh: () => Promise<void>;
  select: (id: string) => void;
}) {
  const [project, choose] = useState(''),
    [input, set] = useState<Obj>(),
    [preview, show] = useState<Obj>(),
    [error, fail] = useState(''),
    [busy, lock] = useState(false);
  const [chosen, pick] = useState<number[]>([]);
  async function run(confirm = false) {
    lock(true);
    fail('');
    try {
      const out = await api('importChats', {
        project,
        bundle: { version: 1, chats: chosen.map((i) => input!.chats[i]) },
        confirm,
        revision: preview?.revision,
      });
      if (!confirm) show(out);
      else {
        await refresh();
        select(out.id);
      }
    } catch (e) {
      fail((e as Error).message);
      show(undefined);
    } finally {
      lock(false);
    }
  }
  return (
    <details className="brief">
      <summary>Import conversations</summary>
      <p>
        Choose a project and a Codex session JSONL, ChatGPT conversations.json, or Meetup transfer file.
        Imported text stays in this profile. A new message can share it with the participants you tag. Files
        and permissions stay separate.
      </p>
      <select
        disabled={busy}
        aria-label="Destination project"
        value={project}
        onChange={(e) => {
          choose(e.target.value);
          show(undefined);
        }}
      >
        <option value="">Choose a project</option>
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.title}
          </option>
        ))}
      </select>
      <input
        type="file"
        disabled={busy}
        accept=".json,.jsonl"
        aria-label="Conversation export"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          show(undefined);
          set(undefined);
          fail('');
          if (!f) return;
          lock(true);
          try {
            pick([]);
            if (f.size > 150000000) throw Error('Split the file into smaller exports.');
            const data = readExport(await f.text());
            if (!data.chats.length) throw Error('No conversations with text.');
            set(data);
            if (data.chats.length === 1) pick([0]);
          } catch (e) {
            fail((e as Error).message);
          } finally {
            lock(false);
          }
        }}
      />
      <small>
        Only the selected conversation text is sent for preview. Check for sensitive content first.
        Attachments and alternate branches are excluded.
      </small>
      {input && (
        <div style={{ maxHeight: 220, overflow: 'auto' }}>
          {input.chats.map((c: Obj, i: number) => (
            <details key={i}>
              <summary>
                <label>
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={chosen.includes(i)}
                    onChange={(e) => {
                      pick(e.target.checked ? [...chosen, i] : chosen.filter((x) => x !== i));
                      show(undefined);
                    }}
                  />
                  {c.title} ({c.messages.length})
                </label>
              </summary>
              {chosen.includes(i) &&
                c.messages.map((m: Obj, j: number) => (
                  <p key={j}>
                    {m.by} / {m.text}
                  </p>
                ))}
            </details>
          ))}
        </div>
      )}
      <button disabled={busy || !project || !chosen.length} onClick={() => run()}>
        Preview import
      </button>
      {error && <p role="alert">{error}</p>}
      {preview && (
        <>
          {preview.summary.map((c: Obj) => (
            <p key={c.key}>
              {c.title} / {c.count} messages {c.existing ? '(already imported)' : ''}
            </p>
          ))}
          <button
            className="primary"
            disabled={busy || preview.summary.every((c: Obj) => c.existing)}
            onClick={() => run(true)}
          >
            Import new chats
          </button>
        </>
      )}
    </details>
  );
}
