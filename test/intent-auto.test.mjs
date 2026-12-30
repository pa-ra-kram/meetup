import test from 'node:test';
import assert from 'node:assert/strict';
import { promptFor } from '../core.mjs';
import { workspaceMode, needsInterpretation, interpretedMode } from '../intent.mjs';

const project = { root: 'mac:main', workspaceKey: 'main', write: true, permission: 'trusted' };
const targets = ['chatgpt'];
const continuation = "Don't stop at each milestone. Go ahead, and finish everything you can without needing my input.";

test('Auto lets the router interpret pacing and continuation without granting automatic writes', () => {
  for (const text of [continuation, 'Do not pause after every step, continue the remaining work.']) {
    const user = { text, access: 'auto' };
    const choice = workspaceMode(user, [], project, targets);
    assert.equal(choice.autoApply, false);
    assert.equal(needsInterpretation(user, choice, project, targets), true);
    assert.equal(interpretedMode('BUILD', user, project), 'build');
    assert.equal(interpretedMode('PLAN', user, project), 'plan');
    assert.equal(interpretedMode('BUILD', user, { ...project, write: false }), 'plan');
  }
});

test('pacing alone, real edit restrictions and manual Discuss do not unlock Build', () => {
  for (const text of ["Don't stop at each milestone.", continuation + ' Do not edit.',
    continuation + ' Review only.', "Don't stop reviewing. No changes."]) {
    const user = { text, access: 'auto' };
    const choice = workspaceMode(user, [], project, targets);
    assert.notEqual(choice.access, 'build');
    assert.equal(needsInterpretation(user, choice, project, targets), false);
    assert.equal(interpretedMode('BUILD', user, project), 'plan');
  }
  const user = { text: continuation, access: 'discuss' };
  const choice = workspaceMode(user, [], project, targets);
  assert.equal(choice.access, 'discuss');
  assert.equal(needsInterpretation(user, choice, project, targets), false);
});

test('Auto prompts distinguish turn access from the composer setting', () => {
  for (const mode of ['discuss', 'plan', 'build']) {
    const prompt = promptFor('chatgpt', [], { by: 'user', text: continuation, automatic: true },
      {}, project, {}, [], mode);
    assert.match(prompt, /Auto selected this mode for this turn only/);
    assert.doesNotMatch(prompt, /ask for Build/);
  }
});

test('short project continuations skip inference and never imply approval',()=>{
 const history=[{by:'user',workspaceKey:project.workspaceKey,targets,id:'a',access:'build',text:'Fix the counter'},{by:'chatgpt',parent:'a',status:'done',text:'Implemented'}];
 for(const [text,mode] of [['Next','build'],['Continue','build'],['Applied','plan'],['Done','plan'],['Next?','plan']]){
  const message={access:'auto',text};
  const choice=workspaceMode(message,history,project,targets);
  assert.equal(choice.access,mode);
  assert.equal(choice.autoApply,false);
  assert.equal(needsInterpretation(message,choice,project,targets),false);
 }
 assert.notEqual(workspaceMode({access:'auto',text:'Next'},history,{...project,workspaceKey:'other'},targets).access,'build');
});
