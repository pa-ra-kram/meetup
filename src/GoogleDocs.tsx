import React from 'react';

export type GoogleStatus = { callback: string; issue?: string; connected: boolean };

export function GoogleDocs({ status, working, connect }: {
  status: GoogleStatus;
  working: boolean;
  connect: () => void;
}) {
  return (
    <section>
      <h3>Google Docs {status.connected && ' - connected'}</h3>
      <p>
        Read document text by link or ID. Google grants read access to all Docs you can open.
        Choose projects and participants separately. Each read needs approval and saves text in chat.
      </p>
      {status.connected && <p>Enable googleDocs in Project connections. Paste a Google Docs link in chat and ask a participant to read it.</p>}
      {status.issue && <p className="warning">{status.issue}</p>}
      <details open={!!status.issue}>
        <summary>Google Cloud setup and privacy</summary>
        <ol>
          <li>Enable the Google Docs API in Google Cloud.</li>
          <li>Configure OAuth consent for documents.readonly. Add your account as a test user if needed.</li>
          <li>Create a Web application OAuth client with this exact redirect URI <code>{status.callback}</code>.</li>
          <li>Save the downloaded JSON as <code>.google-oauth.json</code> in the Meetup data directory on the host, owned by the service user with mode 600.</li>
          <li>Reload Meetup, open Connections and complete Google sign-in.</li>
        </ol>
        <p>
          Meetup stores the refresh token unencrypted in its host database. Disconnect removes the
          local connection. Revoke access in your Google Account to invalidate the grant.
        </p>
      </details>
      {!status.connected && (
        <button type="button" disabled={working || !!status.issue} onClick={connect}>Connect Google Docs</button>
      )}
    </section>
  );
}
