import React, { useState, useEffect } from 'react';
import { account, lan, Pin } from './LanAccount';
import { Plus, ChevronLeft } from 'lucide-react';

type Profile = { id: string; name: string };
const palettes = ['#343942', '#a74431', '#54506b', '#405c7a', '#79624b'];
function Portrait({ index, name }: { index: number; name: string }) {
  return (
    <span className="portrait" style={{ background: palettes[index % palettes.length] }}>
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
  const [selected, select] = useState<Profile>();
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    (lan ? account('profiles') : post('profiles')).then(setProfiles).catch((e) => setError(e.message));
  }, [post]);
  return (
    <section className="profiles">
      <div className="wordmark">
        <img src="/icon.svg" alt="" />
        Meetup
      </div>
      <div className="chooser">
        <h1>{selected ? selected.name : adding ? 'New profile' : 'Choose a profile'}</h1>
        {selected ? (
          <form
            className="unlock"
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy) return;
              const form = e.currentTarget;
              const pin = String(new FormData(form).get('pin'));
              setBusy(true);
              setError('');
              try {
                const result = await account('login', { id: selected.id, pin });
                choose(result.id);
              } catch (err) {
                form.reset();
                form.querySelector('input')?.focus();
                setError((err as Error).message);
                setBusy(false);
              }
            }}
          >
            <Portrait index={profiles!.indexOf(selected)} name={selected.name} />
            <Pin name="pin" label="Enter PIN" focus />
            <div className="pair">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  select(undefined);
                  setError('');
                }}
              >
                <ChevronLeft />
                Back
              </button>
              <button className="primary" disabled={busy}>
                {busy ? 'Checking...' : 'Unlock'}
              </button>
            </div>
          </form>
        ) : adding ? (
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
              <button key={id} onClick={() => (lan ? select(profiles[i]) : choose(id))}>
                <Portrait index={i} name={name} />
                {name}
              </button>
            ))}
            {profiles && !lan && (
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
        Each profile has its own chats, settings and memory.
        <br />
        {!lan && 'Anyone on this Mac can switch profiles. '}Files and provider accounts are shared.
      </p>
    </section>
  );
}
