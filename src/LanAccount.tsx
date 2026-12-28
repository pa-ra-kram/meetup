import React from 'react';
import { LogOut } from 'lucide-react';

export function LanAccount() {
  if (location.protocol !== 'https:') return null;
  async function logout(all: boolean) {
    if (all && !confirm('Sign out every device, including this one?')) return;
    const res = await fetch(all ? '/logout-all' : '/logout', { method: 'POST', redirect: 'manual' });
    if (res.type === 'opaqueredirect' || res.status === 401) location.replace('/');
    else alert('Sign-out failed. Check the connection and try again.');
  }
  return (
    <div style={{ display: 'flex', alignItems: 'center' }}>
      <button className="row" onClick={() => logout(false)}>
        <LogOut />
        Sign out
      </button>
      <button className="quiet" onClick={() => logout(true)}>
        All devices
      </button>
    </div>
  );
}
