import { journey, runBrowser } from '../browser-check.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

test('browser plans reject unapproved origins, traversal and script instructions', () => {
  for (const v of [
    { entry: 'index.html', site: 'https://external.example' },
    { entry: '../a.html' },
    { entry: 'file:///page.html' },
    { entry: 'a.html', steps: 'eval alert()' },
    { entry: 'a.html', steps: 'click a\n'.repeat(20) },
  ])
    assert.throws(() => journey(v));
  assert.equal(
    journey({ entry: 'page', site: 'https://site.example' }, ['https://site.example']).entry,
    'page',
  );
});
test(
  'real browser handles input, draft controls, assertions and blocked navigation',
  { skip: process.env.MEETUP_BROWSER_TEST !== '1' },
  async () => {
    const root = fs.mkdtempSync(join(fs.realpathSync(tmpdir()), 'browser-test-'));
    try {
      const old =
        '<input id="field"><button onclick="document.querySelector(\'p\').textContent=document.querySelector(\'input\').value">Go</button><p></p>';
      fs.writeFileSync(join(root, 'index.html'), old);
      const plan = {
        entry: 'index.html',
        steps: 'fill #field = unique-test-value\nclick button\nexpect unique-test-value\nvisible #draft',
        mobile: true,
      };
      const draft = { changes: [{ name: 'index.html', old, body: old + '<b id="draft">Yes</b>' }] };
      const signal = new AbortController().signal;
      const result = await runBrowser({ root }, draft, plan, signal);
      assert.ok(result.ok, result.text);
      assert.ok(result.screenshot?.length > 200);
      assert.equal(fs.readFileSync(join(root, 'index.html'), 'utf8'), old);
      fs.writeFileSync(join(root,'empty.html'),'<div id="root"></div><script src="/missing.js"></script>');
      const blank=await runBrowser({root},null,{entry:'empty.html'},signal);
      assert.equal(blank.ok,false);
      assert.match(blank.text,/Missing script/);
      assert.match(blank.text,/did not render/);
      const unverified=await runBrowser({root},null,{entry:'index.html'},signal);
      assert.equal(unverified.ok,false);
      assert.match(unverified.text,/assertion/);
      const failed = await runBrowser({ root }, null, { ...plan, steps: 'visible #missing' }, signal);
      assert.equal(failed.ok, false);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
);
