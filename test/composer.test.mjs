import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { once } from 'node:events';
import { randomInt } from 'node:crypto';
import os from 'node:os';
import fs from 'node:fs';

test(
  'browser keeps attachments in their chat, rejects requests and recovers a team review',
  { skip: process.env.MEETUP_BROWSER_TEST !== '1' },
  async () => {
    const tmp = fs.mkdtempSync(join(fs.realpathSync(os.tmpdir()), 'meetup-review-'));
    process.env.MEETUP_HOME = join(tmp, 'data');
    const { start } = await import('../server.mjs');
    const port = randomInt(41000, 50000);
    const root = join(tmp, 'checkout');
    fs.mkdirSync(root);
    let room, fake;
    const calls = [];
    const infer = async (id, prompt, s, images, signal, update, runtime = {}) => {
      calls.push({ id, prompt, images, runtime });
      return fake(id, prompt, s, images, signal, update, runtime);
    };
    const probes=[];
    const server = start(port, infer, async () => [], undefined, async only=>{
      probes.push(only);
      const accounts={chatgpt:'ChatGPT signed in',claude:'Claude login saved',gemini:'100% remaining'};
      return only ? {[only]:accounts[only]} : accounts;
    });
    await once(server, 'listening');
    async function api(action, body = {}) {
      const res = await fetch('http://127.0.0.1:' + port + '/api/' + action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Meetup': '1', Connection: 'close' },
        body: JSON.stringify({ room, ...body }),
      });
      const r = await res.json();
      if (!res.ok) throw Error(r.error);
      return r;
    }
    try {
      room = (await api('state')).rooms[0].id;
      const install = join(os.homedir(), 'Library/Application Support/Meetup Browser/1.66.1');
      const { chromium } = await import(join(install, 'node_modules/playwright-core/index.mjs'));
      const browser = await chromium.launch({
        headless: true,
        chromiumSandbox: true,
        ...(fs.existsSync(
          join(
            install,
            'browsers/chromium_headless_shell-1260/chrome-headless-shell-mac-arm64/chrome-headless-shell',
          ),
        )
          ? {
              executablePath: join(
                install,
                'browsers/chromium_headless_shell-1260/chrome-headless-shell-mac-arm64/chrome-headless-shell',
              ),
            }
          : { channel: 'chrome' }),
      });
      try {
        fake = async () => ({ text: 'fixture' });
        const context = await browser.newContext();
        const page = await context.newPage();
        page.setDefaultTimeout(4000);
        await api('room', { title: 'Room A', project: '', rules: '' });
        const roomB = (await api('new')).id;
        await api('room', { room: roomB, title: 'Room B', project: '', rules: '' });
        await page.addInitScript(() => {
          let f = File.prototype.text;
          File.prototype.text = function () {
            return new Promise((resolve) => {
              window.finishFile = () => resolve(f.call(this));
            });
          };
        });
        await page.goto('http://127.0.0.1:' + port);
        await page.locator('.profileGrid button').first().click();
        await page.getByRole('button', { name: 'Room A', exact: true }).click();
        await page.locator('button.row.selected').filter({ hasText: 'Room A' }).waitFor();
        const msg=page.locator('.composer textarea');
        const send=page.locator('button[title=Send]');
        const recipient=(name)=>page.locator('.recipients').getByRole('button',{name,exact:true});
        const checked = () => page.locator('.recipients [aria-pressed=true]').evaluateAll(nodes =>
          nodes.map(n => n.getAttribute('aria-label') || n.innerText.trim()));
        await page.waitForFunction(() => document.querySelector('.recipients [aria-pressed=true]'));
        assert.deepEqual(await checked(), ['Codex']);
        await recipient('Gemini').click();
        assert.deepEqual(await checked(), ['Codex', 'Gemini']);
        await recipient('Codex').click();
        assert.deepEqual(await checked(), ['Gemini']);
        await recipient('Claude').click();
        await recipient('Codex').click();
        await page.getByLabel('Reply mode').selectOption('sequential');
        assert.deepEqual(await page.locator('.recipients .turnNumber').allTextContents(), ['3','1','2']);
        await recipient('Deselect all').click();
        await page.setViewportSize({ width: 360, height: 740 });
        await recipient('All three').click();
        assert.equal(await page.locator('.composer').evaluate(el => el.scrollWidth <= el.clientWidth), true);
        await recipient('Deselect all').click();
        await page.setViewportSize({ width: 1280, height: 800 });
        if (await page.locator('.app.collapsed').count())
          await page.getByRole('button', {name: 'Show sidebar'}).click();
        const literal='Compare hello@claude.com with the sample `@gemini`';
        await msg.fill(literal);
        await recipient('All three').click();
        assert.equal(await msg.inputValue(),literal);
        await recipient('Deselect all').click();
        assert.ok(await send.isDisabled());
        await msg.press('Enter');
        assert.equal(await msg.inputValue(),literal);
        assert.equal(calls.length,0);
        await recipient('Codex').click();
        await send.click();
        await page.getByText('fixture',{exact:true}).waitFor();
        assert.equal(calls.at(-1).id,'chatgpt');
        assert.equal(await page.locator('article mark').count(),0);
        await msg.fill('@cl');
        await msg.press('Enter');
        assert.equal((await msg.inputValue()).trim(),'@claude');
        await msg.fill('@claude second question');
        await send.click();
        await page.waitForFunction(()=>document.querySelectorAll('article').length===4);
        const first=page.locator('article').nth(1);
        await first.hover();
        await first.locator('button[title=Reply]').click();
        await msg.fill('Please expand on this');
        await send.click();
        await page.waitForFunction(()=>document.querySelectorAll('article').length===6);
        assert.equal(calls.at(-1).id,'chatgpt');
        await page
          .locator('.composer input[type=file]')
          .setInputFiles({
            name: 'Room-A-only.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('Synthetic A only'),
          });
        await page.waitForFunction(() => !!window.finishFile);
        await page.getByRole('button', { name: 'Room B', exact: true }).click();
        await page.locator('button.row.selected').filter({ hasText: 'Room B' }).waitFor();
        await page.locator('.composer textarea').fill('@claude Meeting B');
        await page.evaluate(() => window.finishFile());
        await page.waitForTimeout(100);
        assert.equal(await page.locator('.composer .pills').count(), 0);
        await page.locator('button[title=Send]').click();
        await page.waitForFunction(() => document.querySelectorAll('article').length===2 && document.body.innerText.includes('fixture'));
        assert.ok(!calls.at(-1).prompt.includes('Synthetic A only'));
        fake=async()=>({text:'Request\n```meetup\n{"tool":"memory.search","args":{"q":"test"}}\n```'});
        await page.locator('.composer textarea').fill('@claude Request history');
        await page.locator('button[title=Send]').click();
        page.once('dialog',dialog=>dialog.accept());
        await page.getByRole('button',{name:'Reject request',exact:true}).click();
        await page.getByText('Rejected memory.search').waitFor();

        let signedIn = false;
        fake = async (id, prompt, s, images, signal, update, runtime) => {
          if (!signedIn && id === 'claude') throw Error('Sign in');
          if (runtime.mode === 'build') fs.writeFileSync(join(runtime.dir, 'draft.txt'), 'proposal');
          return { text: runtime.mode === 'plan' ? 'APPROVE' : 'Draft prepared' };
        };
        const project = await api('project', {
          project: { title: 'Demo', root, permission: 'trusted' }, confirmFolder: root,
        });
        room = (await api('new', { project: project.id })).id;
        await api('room', { title: 'Team recovery', project: project.id, rules: '' });
        await api('send', {
          text: '@chatgpt @claude @gemini Fix the navigation', mode: 'team',
          workspaceKey: project.workspaceKey, access: 'build',
        });
        await page.getByRole('button', { name: 'Team recovery', exact: true }).click();
        await page.locator('.retry.failedReply').first().click();
        signedIn = true;
        await page.locator('button[title=Send]').click();
        await page.getByText('Reviewed / awaiting apply').waitFor();
        assert.match(await page.locator('.development summary').innerText(), /2\/2 approved/);
        assert.equal((await api('chat')).messages.at(-1).access, 'plan');
        assert.equal(fs.existsSync(join(root,'draft.txt')), false);
        assert.equal(await page.locator('.retry.failedReply').count(),0);
        assert.doesNotMatch(await page.locator('.messages').innerText(), /Review incomplete|APPROVE/);
        await page.getByText('Review completed on retry').waitFor();

        const button=name=>page.getByRole('button',{name,exact:true});
        // Check the actual root and native controls, including before sign-in
        // on a second tab. A stored override must win over the browser theme.
        await page.emulateMedia({ colorScheme: 'dark' });
        await page.waitForFunction(() => getComputedStyle(document.documentElement).colorScheme === 'dark');
        const scheme = tab => tab.evaluate(() => getComputedStyle(document.documentElement).colorScheme);
        assert.equal(await scheme(page), 'dark');
        await page.locator('.accountMenu .menuToggle').click();
        await button('General').click();
        const appearance = page.getByRole('group', {name:'Appearance'});
        assert.equal(await appearance.locator('[aria-pressed=true]').innerText(), 'System');
        await button('Light').click();
        assert.equal(await scheme(page), 'light');
        await button('Cancel').click();
        assert.equal(await scheme(page), 'dark');
        async function setTheme(label) {
          await page.locator('.accountMenu .menuToggle').click();
          await button('General').click();
          await button(label).click();
          await button('Save changes').click();
          await page.locator('.dialog').waitFor({state:'hidden'});
        }
        await setTheme('Light');
        const second = await page.context().newPage();
        try {
          await second.emulateMedia({ colorScheme: 'dark' });
          await second.goto('http://127.0.0.1:' + port);
          assert.equal(await scheme(second), 'light');
          await setTheme('System');
          await second.waitForFunction(() => !document.documentElement.hasAttribute('data-theme'), null, {timeout:3000});
          assert.equal(await scheme(second), 'dark');
        } finally {
          await second.close();
        }
        await page.emulateMedia({ colorScheme: 'light' });
        await page.waitForFunction(() => getComputedStyle(document.documentElement).colorScheme === 'light');
        async function newChat(title){
          room=(await api('new')).id;
          await api('room',{title,project:'',rules:''});
          await button(title).click();
          await page.locator('button.row.selected').filter({hasText:title}).waitFor();
        }
        async function setDefault(id){
          await page.locator('.accountMenu .menuToggle').click();
          await button('General').click();
          await page.getByLabel('Default assistant').selectOption(id);
          await button('Save changes').click();
          await page.locator('.dialog').waitFor({state:'hidden'});
          assert.equal((await api('state')).settings.defaultAgent,id);
        }
        async function ask(text,id){
          const n=calls.length;
          await msg.fill(text);
          await send.click();
          await page.waitForFunction(()=>document.querySelectorAll('article').length===2 && document.body.innerText.includes('Reply received'));
          assert.deepEqual(calls.slice(n).map(x=>x.id),[id]);
        }
        fake=async()=>({text:'Reply received'});
        await newChat('Default assistant test');
        await ask('No mention','chatgpt');
        assert.equal(probes[0],'chatgpt');
        assert.ok(!probes.includes(undefined),'Healthy default should not wait for a full account check');
        assert.equal(await page.locator('[aria-label="Reply mode"]').count(),0);
        const user = page.locator('article.user').last();
        await user.hover();
        await user.getByRole('button',{name:'Message options'}).click();
        await button('Edit and replace last turn').click();
        await msg.fill('@ge');
        await msg.press('Tab');
        assert.deepEqual(await checked(), ['Gemini']);
        await msg.fill('@gemini Check this');
        assert.deepEqual(await checked(), ['Gemini']);
        await page.locator('.composer [title=Cancel]').click();
        await setDefault('gemini');
        await newChat('Changed default test');
        await ask('New question','gemini');
        await setDefault('none');
        await newChat('Off test');
        await msg.fill('Keep my draft');
        assert.ok(await send.isDisabled());
        await msg.press('Enter');
        assert.equal((await api('chat')).messages.length,0);
        await setDefault('chatgpt');
        fake=async()=>{throw Error('OAuth session expired')};
        await send.click();
        await page.locator('.retry.failedReply').waitFor();
        fake=async()=>({text:'Reply received'});
        await newChat('Automatic fallback test');
        await page.getByText('Codex unavailable. Using Gemini.').waitFor();
        await ask('Hello again','gemini');
        assert.ok(probes.includes(undefined),'Unavailable default must check the alternatives');
        assert.deepEqual(await api('availability'),['gemini','claude']);
        await newChat('Ordered replies');
        await msg.fill('@claude @gemini Check my assumption');
        await page.getByLabel('Reply mode').selectOption('sequential');
        const from = calls.length;
        await send.click();
        await page.waitForFunction(() => document.querySelectorAll('article').length === 3);
        await page.getByText('Reply received', {exact:true}).last().waitFor();
        assert.deepEqual(calls.slice(from).map(x=>x.id), ['claude', 'gemini']);
        assert.equal(await page.locator('.replyLinks').count(), 1);
        await newChat('Compare replies');
        await msg.fill('@gemini @claude Compare these answers');
        await page.getByLabel('Reply mode').selectOption('synthesis');
        await send.click();
        await page.waitForFunction(()=>document.querySelectorAll('article').length >= 4 && !document.querySelector('.composer button[title^=Stop]'));
        const firstOpinion=(await api('chat')).messages.find(m=>m.role==='opinion'&&m.by==='gemini');
        const link=page.locator('.replyLinks a').first();
        assert.equal(await link.getAttribute('href'), '#message-'+firstOpinion.id);
        await link.click();
        await page.waitForFunction(id=>document.activeElement.id==='message-'+id,firstOpinion.id);
      } finally {
        await browser.close();
      }
    } finally {
      const done = once(server, 'close');
      server.stop();
      await done;
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  },
);
