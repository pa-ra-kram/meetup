import test from 'node:test';
import assert from 'node:assert/strict';
import { modelDecision, modelTask, taskChoices } from '../model-policy.mjs';

const defaults = { models: {}, effort: {} };
test('coding, review, decisions and research select the intended task', () => {
  assert.equal(modelTask('build', 'Implement the research page'), 'implementation');
  assert.equal(modelTask('build', '@chatgpt Research the alternatives'), 'analysis');
  assert.equal(modelTask('plan', 'Inspect the source'), 'analysis');
  assert.equal(modelTask('plan', 'Implement this', 'reviewer'), 'analysis');
  for (const text of ['Research local storage', 'Which design?', 'What do you recommend?', 'Decide now'])
    assert.equal(modelTask('discuss', text), 'analysis');
  assert.equal(modelTask('discuss', 'Thanks'), 'routine');
});

test('model routing respects pins, catalog availability and extra credit flags', async () => {
  for (const key of ['models', 'effort']) {
    const pinned = { ...defaults, [key]: { chatgpt: 'manual' } };
    assert.equal(await taskChoices('chatgpt', 'implementation', pinned, assert.fail), pinned);
  }
  const discover = async () => [{ id: 'opus', credits: true }, { id: 'sonnet' }, { id: 'haiku' }];
  assert.equal((await taskChoices('claude', 'analysis', defaults, discover)).models.claude, 'sonnet');
  assert.equal((await taskChoices('claude', 'implementation', defaults, discover)).models.claude, 'haiku');
  assert.equal(await taskChoices('chatgpt', 'analysis', defaults, async () => []), defaults);
  const gemini = await taskChoices('gemini', 'implementation', defaults, async () => [
    { id: 'gemini-3-pro' }, { id: 'gemini-3-flash' },
  ]);
  assert.deepEqual(gemini, { models: { gemini: 'gemini-3-flash' }, effort: {} });
});

test('a missing catalog falls back without substituting another participant', async () => {
  const seen = [];
  const choices = await taskChoices('chatgpt', 'analysis', defaults, async (id) => {
    seen.push(id);
    throw Error('offline');
  });
  assert.deepEqual(seen, ['chatgpt']);
  assert.equal(choices, defaults);
});

test('coding and research use different advertised models and supported effort only', async () => {
  const discover = async () => [
    { id: 'gpt-5.4', efforts: ['high'] },
    { id: 'gpt-5.4-mini', efforts: ['medium'] },
  ];
  const coding = await taskChoices('chatgpt', 'implementation', defaults, discover);
  const analysis = await taskChoices('chatgpt', 'analysis', defaults, discover);
  assert.deepEqual(coding, { models: { chatgpt: 'gpt-5.4-mini' }, effort: { chatgpt: 'medium' } });
  assert.deepEqual(analysis, { models: { chatgpt: 'gpt-5.4' }, effort: { chatgpt: 'high' } });
  assert.deepEqual(defaults, { models: {}, effort: {} });
});

test('sticky Build routes contextual decisions without promoting quoted tasks or coding labels', () => {
  for (const text of [
    'Finish the current draft. Next should we implement a database?',
    '@chatgpt The draft is ready, could you compare the options?',
    'Fix this and then research alternatives.',
    'One more thing. Review the proposed changes.',
  ]) assert.equal(modelTask('build', text), 'analysis', text);
  for (const text of [
    'Implement the research page and fix the review button.',
    'Add the tooltip "Should we proceed?"',
    '  > Compare both designs\nFix the button.',
    'Create a test for `which model`.',
  ]) assert.equal(modelTask('build', text), 'implementation', text);
});

test('routing explains manual choices, missing catalogs and excluded models', async () => {
  const decide = (catalog) => modelDecision('claude', 'analysis', defaults, async () => catalog);
  assert.match((await decide([])).reason, /unavailable/);
  const excluded = await decide([{ id: 'opus', credits: true }]);
  assert.equal(excluded.choices, defaults);
  assert.match(excluded.reason, /no eligible/);
  const manual = await modelDecision('claude', 'analysis', { models: { claude: 'custom' }, effort: {} }, assert.fail);
  assert.match(manual.reason, /Manual/);
});

test('routing ignores pasted examples and distinguishes follow-up questions from descriptions', () => {
  for (const text of [
    '@claude Thanks for "Which should we use?"',
    '> Review the approach\nThanks.',
    'Label: `research`',
    'Example:\n```js\nshould.review()\n```',
  ]) assert.equal(modelTask('discuss', text), 'routine', text);
  assert.equal(modelTask('discuss', 'Compare "A" and "B"'), 'analysis');
  assert.equal(modelTask('build', 'Fix this, which broke yesterday.'), 'implementation');
  assert.equal(modelTask('build', 'Given these options, which one fits best?'), 'analysis');
});

test('catalog discovery retries failures and empty results and shares successful lookups', async () => {
  const { catalogCache } = await import('../models.mjs');
  let calls = 0;
  const lookup = catalogCache(async () => {
    calls++;
    if (calls === 1) throw Error('offline');
    return calls === 2 ? [] : [{ id: 'opus' }];
  });
  const first = lookup('claude');
  assert.equal(lookup('claude'), first);
  assert.deepEqual(await first, []);
  assert.deepEqual(await lookup('claude'), []);
  assert.deepEqual(await lookup('claude'), [{ id: 'opus' }]);
  assert.deepEqual(await lookup('claude'), [{ id: 'opus' }]);
  assert.equal(calls, 3);
});

test('an older failed lookup cannot evict a refreshed catalog', async () => {
  const { catalogCache } = await import('../models.mjs');
  const pending = Promise.withResolvers();
  let calls = 0;
  const lookup = catalogCache(() => ++calls === 1 ? pending.promise : [{ id: 'opus' }]);
  const old = lookup('claude');
  const fresh = lookup('claude', true);
  await fresh;
  pending.reject(Error('timeout'));
  assert.deepEqual(await old, []);
  assert.equal(lookup('claude'), fresh);
});

test('current task preferences resolve catalog aliases without opting into credits',async()=>{
 const available=async()=>['gpt-6.3-astra','gpt-6.2-sol','gpt-6-luna'].map(id=>({id}));
 for(const [task,slug] of [['analysis','gpt-6.3-astra'],['implementation','gpt-6.2-sol'],['routine','gpt-6-luna']])
  assert.equal((await taskChoices('chatgpt',task,defaults,available)).models.chatgpt,slug);
});
