import React, { useState } from 'react';
import { KeyRound, Plus } from 'lucide-react';

export const lan = location.protocol === 'https:';

export function lockScreen() {
  history.replaceState(null, '');
  location.replace('/');
}

export async function signOut(id: string, all = false) {
  if (all && !confirm('Sign out this profile on every device?')) return;
  try {
    const res = await fetch(all ? '/logout-all' : '/logout', {
      method: 'POST',
      headers: { 'X-Meetup-Profile': id },
      redirect: 'error',
    });
    if (res.ok || res.status === 401) return lockScreen();
  } catch {}
  alert('Could not sign out. Check your connection and try again.');
}

export async function account(path: string, data?: Record<string, string>) {
  const res = await fetch(
    '/' + path,
    data
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
          redirect: 'error',
        }
      : { redirect: 'error' },
  );
  const result = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && path !== 'login' && !result.error) lockScreen();
    throw Error(result.error || 'Could not reach Meetup. Try again.');
  }
  return result;
}

export function Pin({ label, name, focus = false }: { label: string; name: string; focus?: boolean }) {
  return (
    <label className="field">
      {label}
      <input
        type="password"
        inputMode="numeric"
        name={name}
        autoFocus={focus}
        autoComplete={name === 'pin' ? 'current-password' : 'new-password'}
        required
        minLength={4}
        maxLength={64}
        pattern="[0-9]{4,64}"
        title="Enter at least 4 digits"
      />
    </label>
  );
}

// Keep credentials outside the general settings form, provider context and drafts.
export function LanAccount({ id }: { id: string }) {
  const [mode, setMode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const adding = mode === 'add-profile';
  function show(next: string) {
    setMode(next);
    setMessage('');
    setError('');
  }
  if (!lan) return null;
  return (
    <div className="account">
      {!mode ? (
        <div className="pair">
          <button className="secondary" onClick={() => show('change-pin')}>
            <KeyRound />
            Change PIN
          </button>
          {id === 'default' && (
            <button className="secondary" onClick={() => show('add-profile')}>
              <Plus />
              Add profile
            </button>
          )}
          <button className="quiet" onClick={() => signOut(id, true)}>
            Sign out on all devices
          </button>
        </div>
      ) : (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy) return;
            const fields = new FormData(e.currentTarget);
            const pin = String(fields.get('pin'));
            const newPin = String(fields.get('newPin'));
            if (newPin !== fields.get('confirm')) return setError('The new PINs do not match.');
            setBusy(true);
            setError('');
            try {
              await account(mode, { id, pin, newPin, name: String(fields.get('name') || '') });
              show('');
              setMessage(
                adding
                  ? 'Profile created. Choose Switch profile to sign in.'
                  : 'PIN changed. Other devices have been signed out of this profile.',
              );
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <strong>{adding ? 'Add profile' : 'Change PIN'}</strong>
          {adding && (
            <label className="field">
              Profile name
              <input name="name" required maxLength={48} autoFocus />
            </label>
          )}
          <Pin name="pin" label={adding ? 'Your owner PIN' : 'Current PIN'} focus={!adding} />
          <Pin
            name="newPin"
            label={adding ? 'New profile PIN (at least 4 digits)' : 'New PIN (at least 4 digits)'}
          />
          <Pin name="confirm" label="Confirm new PIN" />
          {error && <p role="alert">{error}</p>}
          <div className="pair">
            <button type="button" disabled={busy} onClick={() => show('')}>
              Cancel
            </button>
            <button type="submit" disabled={busy} className="primary">
              {adding ? 'Create profile' : 'Update PIN'}
            </button>
          </div>
        </form>
      )}
      {message && <p role="status">{message}</p>}
    </div>
  );
}
