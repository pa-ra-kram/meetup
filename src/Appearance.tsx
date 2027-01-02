import React, { useLayoutEffect, useState } from 'react';

const storageKey = 'meetupTheme';
type Theme = 'system' | 'light' | 'dark';
const root = document.documentElement;
const system = matchMedia('(prefers-color-scheme: dark)');

function read(): Theme {
  try {
    const value = localStorage.getItem(storageKey);
    if (value === 'light' || value === 'dark') return value;
  } catch {}
  return 'system';
}

function apply(theme: Theme) {
  if (theme === 'system') root.removeAttribute('data-theme');
  else root.dataset.theme = theme;
}

// Run before the stylesheet paints, even on the profile picker. Keep the
// device preference current while a temporary or saved override is active.
const syncSystem = () => root.toggleAttribute('data-system-dark', system.matches);
syncSystem();
system.addEventListener('change', syncSystem);
apply(read());
window.addEventListener('storage', (event) => {
  if (event.key === storageKey || event.key === null) apply(read());
});
window.addEventListener('pageshow', (event) => {
  if (event.persisted) {
    syncSystem();
    apply(read());
  }
});

export function saveAppearance(theme?: Theme) {
  if (!theme) return;
  try {
    if (theme === 'system') localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey, theme);
  } catch {
    throw Error('Cannot save appearance in this browser. Check site storage permissions.');
  }
}

// Only an explicit change is saved. Cancelling, including Escape, restores
// the latest saved preference, which may have changed in another tab.
export function Appearance({ value, change }: { value?: Theme; change: (next: Theme) => void }) {
  const [saved, update] = useState(read);
  useLayoutEffect(() => {
    function refresh() {
      update(read());
      if (value) apply(value);
    }
    if (value) apply(value);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener('storage', refresh);
      apply(read());
    };
  }, [value]);
  return (
    <div className="field">
      Appearance
      <div className="tabs" role="group" aria-label="Appearance">
        {(['system', 'light', 'dark'] as const).map((theme) => (
          <button
            key={theme}
            type="button"
            aria-pressed={(value ?? saved) === theme}
            className={(value ?? saved) === theme ? 'selected' : undefined}
            onClick={() => change(theme)}
          >
            {theme[0].toUpperCase() + theme.slice(1)}
          </button>
        ))}
      </div>
      <small>System follows your device. This setting applies to all profiles in this browser.</small>
    </div>
  );
}
