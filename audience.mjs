import { ids, recipients, pendingMention, route } from './core.mjs';
import { imageCommand, workspaceMode, needsInterpretation } from './intent.mjs';

export function availability(report,health={}) {
  return ids.filter(id => {
    const notice=health[id]?.notice || '';
    if (notice.startsWith('Last request failed authentication.')) return false;
    const reset=notice.match(/Limit reached.*Reset at (\S+)\.$/)?.[1];
    if (reset && Date.parse(reset)>Date.now()) return false;
    const value = report[id] || '';
    return /^(ChatGPT signed in|Claude login saved)/.test(value) ||
      (id === 'gemini' && /% remaining/.test(value) && !/Limit reached|(?:^|\s)0% remaining/.test(value));
  });
}

// Explicit choices and replies never fail over. An unavailable default can
// only be replaced before the send, with the destination shown to the user.
export function audience(input, history, room, settings, project, available) {
  const {text='', note, selected, quote} = input;
  if (note) return {targets:[], source:'note'};
  const tags=recipients(text);
  const typed=tags.length>0;
  const image=imageCommand(text);
  const manual=typed ? [...new Set([...tags,...(selected||[])])] : selected;
  if (manual!=null) return {targets:manual,source:typed?'tags':'selection'};
  if (pendingMention(text)) return {targets:[],source:'mention'};
  const author=quote && history.find(m=>m.id===quote)?.by;
  if (ids.includes(author)) return {targets:[author],source:'reply'};
  const last = route(text,history,false,room.continueLast!==false);
  if (last.length && !(image && last[0]==='claude')) return {targets:last,source:'continue'};
  const preferred=settings.defaultAgent ?? 'chatgpt';
  if (!ids.includes(preferred)) return {targets:[],source:'disabled'};
  const candidates=[...new Set([preferred,...ids])];
  for (const id of candidates) {
    if (image && id==='claude') continue;
    const choice=workspaceMode(input,history,project,[id]);
    const native=choice.access!=='discuss'||needsInterpretation(input,choice,project,[id]);
    const device=native && project?.root?.startsWith('mac:')?'mac':'server';
    const list=available[device];
    if (!list) return {targets:[],source:'checking',device};
    if (list.includes(id)) return {targets:[id],source:id===preferred?'default':'fallback',device};
  }
  return {targets:[],source:'unavailable'};
}
