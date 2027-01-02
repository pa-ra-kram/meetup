// Only use explicit counters from provider events. Token totals do not
// describe the remaining allowance on a subscription.
export function quotaNotice(percent, reset) {
  if (!Number.isFinite(percent) || percent < 0 || percent > 20) return '';
  const level = percent === 0 ? 'Limit reached' : percent <= 5 ? 'Very low quota' : 'Low quota';
  const when = Number.isSafeInteger(reset) && reset > Date.now() / 1000 && reset < 1e11
    ? ' Reset at ' + new Date(reset * 1000).toISOString() + '.' : '';
  return level + ' (' + (percent > 0 && percent < 1 ? '<1' : Math.floor(percent)) + '% remaining).' + when;
}

export function eventNotice(id, event) {
  if (id === 'claude' && event.type === 'rate_limit_event') {
    const info = event.rate_limit_info;
    if (info?.status === 'rejected') return quotaNotice(0, info.resetsAt);
    if (info?.status === 'allowed_warning') return 'Approaching a Claude usage limit.';
  }
  if (id === 'chatgpt' && event.type === 'token_count') {
    const limits = event.rate_limits;
    const windows = [limits?.primary, limits?.secondary]
      .filter(w => Number.isFinite(w?.used_percent) && w.used_percent <= 100)
      .sort((a, b) => b.used_percent - a.used_percent);
    if (windows.length) return quotaNotice(100 - windows[0].used_percent, windows[0].resets_at);
  }
  return '';
}

export function geminiStatus(response) {
  const rows = String(response || '').split('\n').filter(s => s.startsWith('Gemini Models'));
  const summaries = rows.map(line => {
    const [, name, remaining] = line.split('\t');
    const value = remaining?.trim().match(/^(\d+(?:\.\d+)?)\s*%(?:\s+(?:remaining|left))?$/i);
    if (!value || Number(value[1]) > 100) return '';
    const percent = Number(value[1]);
    return (name || 'Gemini').slice(0, 64) + ' - ' + (quotaNotice(percent) || percent + '% remaining');
  }).filter(Boolean);
  return summaries.join(' / ') || 'Gemini quota unknown. Check Google sign-in on the host.';
}

export function connectionNotice(c, origin, now = Date.now()) {
  if (c.registration && (c.callback || 'http://127.0.0.1:4317/oauth') !== origin + '/oauth')
    return 'Address changed. Reconnect to sign in.';
  if (c.nonce) return c.expires > now ? 'Sign-in pending' : 'Sign-in expired. Reconnect.';
  if (c.registration && !c.tokens) return 'Sign-in required. Reconnect.';
  if (c.tokenExpires && c.tokenExpires <= now)
    return c.tokens?.refresh_token ? 'Refresh due on next use' : 'Sign-in expired. Reconnect.';
  return '';
}

// A failed request stays in the transcript. Its sign-in action is only useful
// until this provider on this device has reconnected or answered again.
// Fixed messages only. Provider output may include private account details.
export function claudeAuthIssue(details) {
  if (/keychain|user interaction is not allowed|errSecInteractionNotAllowed/i.test(details))
    return 'Claude cannot access the macOS Keychain. Check the login Keychain on the machine running Claude, then check accounts again.';
  if (/another .*refreshing|refresh (?:lock|in progress)|renewal in progress|\.oauth_refresh\.lock/i.test(details))
    return 'Claude is renewing its session. Wait a moment and try again.';
  if (/ECONNRESET|ENOTFOUND|ETIMEDOUT|network error|fetch failed|socket hang up|timed? ?out|\b50[234]\b/i.test(details))
    return 'Claude could not reach the service. Try again shortly.';
  if (/invalid.grant|revoked|refresh token (?:has |was )?(?:expired|invalid)/i.test(details))
    return 'Claude rejected the saved session. Sign in again.';
  if (/oauth session expired|token (?:has )?expired|login expired|could not be refreshed|failed to refresh|refresh failed/i.test(details))
    return 'Claude could not renew the saved session. Sign in again.';
  if (/not (?:logged|signed) in|logged out|signed out|please run (?:\/login|claude auth login)/i.test(details))
    return 'Claude has no active login here. Sign in again.';
  if (/\b401\b|authentication_error|unauthorized|invalid bearer token|invalid oauth/i.test(details))
    return 'Claude rejected the current login. Sign in again.';
  return '';
}

export function claudeStatus(info, now = Date.now()) {
  if (info?.loggedIn === false) return 'Claude has no active login here. Sign in again.';
  if (info?.loggedIn !== true) return 'Could not check the Claude account. Try again.';
  if (info.authMethod !== 'claude.ai') return 'Select a Claude subscription at sign-in.';
  // loginExpiresAt is the lifetime of the login, not a short-lived access token.
  if (typeof info.loginExpiresAt === 'string' && Date.parse(info.loginExpiresAt) <= now)
    return 'Claude login expired. Sign in again.';
  return 'Claude login saved. A request is needed to verify the session.';
}

export function needsLogin(message) {
  return /sign[ -]in|signed out|logged out|not logged in|failed authentication|login expired|auth login|oauth session expired|reconnect on|google needs verification/i.test(message);
}

export function resolvedLogin(message, server, mac) {
  if (message.status !== 'failed' || !message.error || !needsLogin(message.error)) return false;
  const health = (message.execution === 'Mac' ? mac : server)[message.by];
  return Math.max(health?.last || 0, health?.connected || 0) > (message.finishedAt || message.at);
}
