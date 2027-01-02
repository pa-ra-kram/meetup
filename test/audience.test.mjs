import test from 'node:test';
import assert from 'node:assert/strict';
import {audience,availability} from '../audience.mjs';
import {ids,mentionParts,withoutMentions} from '../core.mjs';

const history=[{by:'claude',id:'answer'},{by:'user',targets:['gemini']}];
const resolve=(input={},messages=[],defaultAgent='chatgpt',server=ids)=>
  audience({text:'Hello',...input},messages,{}, {defaultAgent},undefined,{server}).targets;

test('use Codex or the first available assistant only for unaddressed turns',()=>{
  assert.deepEqual(resolve(),['chatgpt']);
  assert.deepEqual(resolve({},[],'claude'),['claude']);
  assert.deepEqual(resolve({},[],'chatgpt',['claude','gemini']),['gemini']);
  assert.deepEqual(resolve({},[],'none'),[]);
  assert.deepEqual(resolve({},[],'chatgpt',[]),[]);
  assert.deepEqual(resolve({},history),['gemini']);
  assert.deepEqual(resolve({},[...history,{by:'user',targets:ids}]),['chatgpt']);
  assert.deepEqual(resolve({quote:'answer'},history),['claude']);
  assert.deepEqual(resolve({quote:'answer',selected:['chatgpt']},history),['chatgpt']);
  assert.deepEqual(resolve({text:'@gemini',quote:'answer'},history),['gemini']);
  assert.deepEqual(resolve({text:'@codex hello'},[],'claude',['claude']),['chatgpt']);
  assert.deepEqual(resolve({note:true,text:'@all hi'}),[]);
  assert.deepEqual(resolve({text:'@cl'},history),[]);
  assert.deepEqual(resolve({text:'/image sample'},[],'claude'),['chatgpt']);
  assert.deepEqual(availability({chatgpt:'CLI missing on host.',claude:'Claude login saved.',gemini:'Weekly - 98% remaining'}),['gemini','claude']);
  assert.deepEqual(availability({chatgpt:'Check ChatGPT sign-in',claude:'Login expired.',gemini:'Weekly - 98% remaining / Limit reached (0% remaining).'}),[]);
});
test('the fallback is selected on the execution device',()=>{
  const project={root:'mac:demo',workspaceKey:'key',write:true};
  const lists={mac:['claude'],server:['gemini']};
  for(const [access,id] of [['discuss','gemini'],['plan','claude'],['build','claude']])
    assert.deepEqual(audience({text:'Fix this',access},[],{},{},project,lists).targets,[id]);
});
test('recipient edits preserve literal mentions and code',()=>{
  const body='hero@claude.com `@gemini`\n> @all\n```js\n@codex\n```';
  assert.equal(withoutMentions('@claude '+body),body);
  assert.equal(mentionParts(body).some(p=>p.id),false);
});
