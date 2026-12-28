import { lockScreen } from './LanAccount';
import React from 'react';
import { Plug } from 'lucide-react';
type Obj = Record<string, any>;
export async function post(action: string, payload: Obj = {}, profileId = 'default') {
  const res = await fetch('/api/' + action, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/json', 'X-Meetup': '1', 'X-Meetup-Profile': profileId },
    body: JSON.stringify(payload),
  });
  if (res.status === 401 && location.protocol === 'https:') lockScreen();
  if (
    res.redirected ||
    [401, 403].includes(res.status) ||
    !res.headers.get('content-type')?.includes('application/json')
  )
    throw Error('Meetup access unavailable. Check your network or sign in again in another tab.');
  const data = await res.json();
  if (!res.ok) throw Error(data.error);
  return data;
}
export function Avatar({ id, name }: { id: string; name?: string }) {
  return (
    <span className={'avatar ' + id} aria-hidden="true">
      {id === 'gemini' ? (
        <svg viewBox="0 0 32 32">
          <defs>
            <linearGradient id="g" x2=".75" y2="1">
              <stop stopColor="#e34057" />
              <stop offset=".34" stopColor="#5579f3" />
              <stop offset=".75" stopColor="#3972f7" />
              <stop offset="1" stopColor="#68cee3" />
            </linearGradient>
          </defs>
          <path fill="url(#g)" d="M16 0Q18 14 32 16Q18 18 16 32Q14 18 0 16Q14 14 16 0Z" />
        </svg>
      ) : id === 'claude' ? (
        <svg viewBox="0 0 32 32">
          {Array.from({ length: 13 }, (_, i) => (
            <path
              key={i}
              fill="#d6683c"
              transform={'rotate(' + (i * 360) / 13 + ' 16 16)'}
              d={'M14 17 L15 ' + (i % 3 === 0 ? 3 : 1) + ' L17 1 L18 17Z'}
            />
          ))}
        </svg>
      ) : id === 'chatgpt' ? (
        <svg viewBox="0 0 32 32">
          {Array.from({ length: 6 }, (_, i) => (
            <path
              key={i}
              fill="none"
              stroke="currentColor"
              strokeWidth="2.1"
              strokeLinejoin="round"
              transform={'rotate(' + i * 60 + ' 16 16)'}
              d="M11.5 18.6V9.7a6.5 6.5 0 0 1 12.4-2.9L25 9.1 M11.5 13.4l8-4.6"
            />
          ))}
        </svg>
      ) : id === 'tool' ? (
        <Plug />
      ) : (
        name?.[0]?.toUpperCase() || 'N'
      )}
    </span>
  );
}
export const IconButton = ({
  title,
  children,
  click,
  disabled = false,
}: {
  title: string;
  children: React.ReactNode;
  click: () => void;
  disabled?: boolean;
}) => (
  <button className="icon" title={title} aria-label={title} disabled={disabled} onClick={click}>
    {children}
  </button>
);
export const extraction =
  'Prepare a profile of me from your available memories, instructions and conversation history. Include my background, experience, projects, preferences, corrections and working practices. Separate confirmed facts from assumptions, flag stale or conflicting information, omit secrets and sensitive client information, and never fill in missing facts.';
export function readAttachment(file: File): Promise<Obj> {
  if (file.size > 4000000) throw Error('Each attachment must be below 4 MB.');
  const info = { name: file.name, mime: file.type };
  if (file.type.startsWith('image/') || file.type === 'application/pdf')
    return new Promise((ok, fail) => {
      const reader = new FileReader();
      reader.onerror = fail;
      reader.onload = () =>
        ok({
          ...info,
          [file.type.startsWith('image/') ? 'image' : 'text']: String(reader.result).split(',')[1],
        });
      reader.readAsDataURL(file);
    });
  return file.text().then((text) => ({ ...info, text }));
}
