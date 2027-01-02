import React, {useEffect, useState} from 'react';
import { Avatar, post } from './chat-ui';
import { ids, people } from '../core.mjs';
import { Check } from 'lucide-react';

export const labels:Record<string,string>={...people,chatgpt:'Codex'};

export function useAvailability(profile:string, room:string, mac:boolean, connected:boolean, preferred:string|undefined, image:boolean, health:string) {
  const key=JSON.stringify([preferred,image]);
  const [lists,set]=useState<{key:string;devices:Record<string,string[]>}>({key,devices:{}});
  useEffect(()=>{
    if (!room || !connected || !preferred || preferred==='none') return;
    let current=true;
    function refresh(){
      for (const device of mac?['server','mac']:['server']) {
        post('availability',{room,device,quick:true,image},profile).catch(()=>[]).then(ids=>{
          if(current)set(prev=>({key,devices:{...(prev.key===key?prev.devices:{}),[device]:ids}}));
        });
      }
    }
    refresh();
    window.addEventListener('focus',refresh);
    window.addEventListener('meetup-accounts',refresh);
    return ()=>{current=false;window.removeEventListener('focus',refresh);window.removeEventListener('meetup-accounts',refresh)};
  },[room,mac,profile,connected,health,key]);
  return lists.key===key ? lists.devices : {};
}

type Props={targets:string[]; image:boolean; implicit:boolean; choose:(ids:string[])=>void};
export function Recipients({targets,image,implicit,choose}:Props){
  const options=ids.filter(id=>!image || id!=='claude');
  const full=options.every(id=>targets.includes(id))&&targets.length===options.length;
  return <div className="recipients" role="group" aria-label="Who should reply">
    {ids.filter(id=>options.includes(id)||targets.includes(id)).map(id=>{
      const active=targets.includes(id);
      return <button key={id} type="button" aria-pressed={active}
        onClick={()=>choose(image && id==='claude' ? targets.filter(t=>t!==id) : implicit || !active && targets.length===0 ? [id] :
          active ? targets.filter(t=>t!==id) : [...targets,id])}>
        <Avatar id={id}/>{labels[id]}{active && <Check/>}
      </button>;
    })}
    <button className="everyone" onClick={()=>choose(full?[]:options)}>{full?'Clear':image?'Both':'All three'}</button>
  </div>;
}

export function DefaultAgent({value,change}:{value:string;change:(id:string)=>void}){
  return <>
    <label className="field">Default assistant
      <select value={value} onChange={e=>change(e.target.value)}>
        {ids.map(id=><option key={id} value={id}>{labels[id]}</option>)}
        <option value="none">Off - choose a recipient</option>
      </select>
    </label>
    <small>Applies to new chats and follow-ups after a group reply. {value!=='none' && 'If unavailable, Meetup selects the first available assistant in this order - Codex, Gemini, Claude. '}One-on-one chats stay with the same assistant.</small>
  </>;
}
