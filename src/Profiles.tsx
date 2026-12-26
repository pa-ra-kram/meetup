import React, { useState, useEffect } from 'react';
import { Plus, ChevronLeft } from 'lucide-react';

type Profile = { id: string; name: string };
const palettes = [
  ['#18473e', '#53aa86', '#e6c76e'],
  ['#332b56', '#9078b7', '#f5a687'],
  ['#8c3528', '#dd674a', '#f9cf79'],
  ['#193b5d', '#4581a2', '#a5dace'],
  ['#594423', '#af823b', '#f2be87'],
];

function Portrait({ index, name }: { index: number; name: string }) {
  const [ink, mid, light] = palettes[index % palettes.length];
  return (
    <span className="portrait">
      <svg viewBox="0 0 112 112" aria-hidden="true">
        <path fill={ink} d="M0 0h112v112H0z" />
        <g transform={`rotate(${90 * (index % 4)} 56 56)`}>
          <circle fill={mid} cx="14" cy="116" r="62" />
          <circle fill={light} cx="0" cy="112" r="37" />
          <path fill={mid} d="M62 0h50v50A50 50 0 0 1 62 0" />
          <path fill={light} d="M84 0h28v28A28 28 0 0 1 84 0" />
        </g>
      </svg>
      <b>
        {name
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .map((s) => Array.from(s)[0])
          .join('')
          .toUpperCase()}
      </b>
    </span>
  );
}

export function ProfilePicker({
  choose,
  post,
}: {
  choose: (id: string) => void;
  post: (action: string, data?: Record<string, unknown>) => Promise<any>;
}) {
  const [profiles, setProfiles] = useState<Profile[]>();
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    post('profiles')
      .then(setProfiles)
      .catch((e) => setError(e.message));
  }, [post]);
  return (
    <section className="profiles">
      <div className="wordmark">
        <img src="/icon.svg" alt="" />
        Meetup
      </div>
      <div className="chooser">
        <h1>{adding ? 'New profile' : 'Who is here?'}</h1>
        {adding ? (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!name.trim() || busy) return;
              setBusy(true);
              try {
                choose((await post('create-profile', { name })).id);
              } catch (err) {
                setError((err as Error).message);
                setBusy(false);
              }
            }}
          >
            <Portrait index={profiles?.length || 0} name={name || '?'} />
            <label className="field">
              Name
              <input
                autoFocus
                autoComplete="off"
                placeholder="Profile name"
                maxLength={48}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <div className="pair">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setAdding(false);
                  setError('');
                }}
              >
                <ChevronLeft />
                Back
              </button>
              <button className="primary" disabled={busy || !name.trim()}>
                Create profile
              </button>
            </div>
          </form>
        ) : (
          <div className="profileGrid">
            {profiles?.map(({ id, name }, i) => (
              <button key={id} onClick={() => choose(id)}>
                <Portrait index={i} name={name} />
                {name}
              </button>
            ))}
            {profiles && (
              <button onClick={() => setAdding(true)}>
                <span className="addProfile">
                  <Plus />
                </span>
                Add profile
              </button>
            )}
          </div>
        )}
        {!profiles && !error && <p>Loading profiles...</p>}
        {error && <p role="alert">{error}</p>}
      </div>
      <p>
        Each profile has its own chats, projects, settings and memory.
        <br />
        Anyone on this Mac can switch profiles. Files and provider accounts are shared.
      </p>
    </section>
  );
}
