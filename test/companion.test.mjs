import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';
import { EventEmitter, once } from 'node:events';
import { createBridge, fingerprint } from '../bridge.mjs';

const token = '1'.repeat(64);
const offer = {
  kind: 'poll', scopedCad: true,
  shares: [{ name: 'example', write: true, freecad: true }],
  tools: [{ name: 'list_documents', annotations: { readOnlyHint: true } }],
};
test('Mac work is not replayed when offline, cancelled, or revoked', async () => {
  const b = createBridge(fingerprint(token));
  const p = { root: 'mac:example', id: 'abc', write: true };
  assert.throws(() => b.call(p, 'turn'), /offline/);
  const res = new EventEmitter();
  const next = b.exchange(offer, res);
  const ctl = new AbortController();
  const job = b.call(p, 'turn', {}, ctl.signal);
  const first = await next;
  ctl.abort();
  await assert.rejects(job, /Stopped/);
  assert.deepEqual(await b.exchange({ kind: 'progress', id: first.id }, res), { cancel: true });
  const partial = b.call(p, 'apply');
  const firstWrite = await b.exchange(offer,res);
  await b.exchange({kind:'result',id:firstWrite.id,error:'Partial rollback',uncertain:true},res);
  await assert.rejects(partial,e=>e.uncertain===true);
  const applied = b.call(p, 'apply');
  const sent = await b.exchange(offer, res);
  assert.equal(sent.op, 'apply');
  b.stop();
  await assert.rejects(applied,e=>e.uncertain===true && /No action was replayed/.test(e.message));
  assert.deepEqual(await b.exchange({ kind: 'result', id: sent.id }, res), { cancel: true });
  b.revoke();
  assert.equal(b.accepts(token), false);
  await assert.rejects(b.exchange(offer, res), /revoked/);
});

test(
  'Mac builds pass through the owner gateway, review the exact draft, apply and undo',
  {
    skip: !!process.env.MEETUP_TEST_PORT,
    timeout: 30000,
  },
  async (t) => {
    const root = fs.mkdtempSync(join(fs.realpathSync(tmpdir()), 'meetup-companion-'));
    const home = join(root, 'service');
    const local = join(root, 'repo');
    for (const path of [home, local]) fs.mkdirSync(path);
    const file = join(local, 'sample.js');
    fs.writeFileSync(file, 'old');
    const config = { shares: { example: { path: local, write: true, freecad: true } } };
    const previous = process.env.MEETUP_HOME;
    process.env.MEETUP_HOME = home;
    const { execute } = await import('../companion.mjs');
    const { start } = await import('../server.mjs');
    const { gateway, provision } = await import('../gateway.mjs');
    const host = 'chat.test',
      origin = 'https://' + host;
    const access = { origin, owner: 'owner', key: 'a'.repeat(64) };
    fs.writeFileSync(join(home, '.lan.json'), JSON.stringify(access), { mode: 0o600 });
    fs.writeFileSync(join(home, '.companion.json'), JSON.stringify({ digest: fingerprint(token) }), {
      mode: 0o600,
    });
    const app = start(
      0,
      async () => {
        throw Error('Unexpected server execution');
      },
      async () => [],
    );
    await once(app, 'listening');
    provision(home, 'default', '0885');
    const gate = gateway({ ...access, backendPort: app.address().port }, home).listen(0, '127.0.0.1');
    await once(gate, 'listening');
    let cookie = '',
      stopping = false;
    t.after(() => {
      stopping = true;
      gate.closeAllConnections();
      gate.close();
      app.stop();
      if (previous) process.env.MEETUP_HOME = previous;
      else delete process.env.MEETUP_HOME;
      fs.rmSync(root, { recursive: true, force: true });
    });
    const post = (path, body = {}, headers = {}) =>
      new Promise((resolve, reject) => {
        const q = http.request(
          {
            hostname: '127.0.0.1',
            port: gate.address().port,
            path,
            method: 'POST',
            headers: {
              host,
              origin,
              cookie,
              'x-forwarded-proto': 'https',
              'content-type': 'application/json',
              'x-meetup-profile': 'default',
              'x-meetup': '1',
              ...headers,
            },
          },
          (r) => {
            let text = '';
            r.on('data', (b) => (text += b));
            r.on('end', () => {
              if (r.headers['set-cookie']) cookie = r.headers['set-cookie'][0].split(';')[0];
              if (r.statusCode !== 200) return reject(Error(path + ' ' + r.statusCode + ' ' + text));
              try {
                resolve(JSON.parse(text));
              } catch (e) {
                reject(e);
              }
            });
          },
        );
        q.on('error', reject);
        q.end(JSON.stringify(body));
      });
    const api = (name, b, headers) => post('/api/' + name, b, headers);
    const device = (body, secret = token) =>
      post('/companion/v1', body, { 'x-meetup-device': secret, cookie: '' });
    await assert.rejects(device(offer, '2'.repeat(64)), /403/);
    await assert.rejects(api('state', {}, { 'x-meetup-device': token }), /401/);
    await post('/login', { id: 'default', pin: '0885' });
    await assert.rejects(post('/companion/v1', offer), /403/);
    let calls = 0,
      failure;
    const infer = async (by, prompt, choices, images, signal, update, runtime) => {
      const path = join(runtime.dir, 'sample.js');
      if (prompt.includes('Parallel worktrees.')) {
        fs.writeFileSync(join(runtime.dir,by+'.js'),by);
        return {text:'Done'};
      }
      calls++;
      if (runtime.mode === 'build') fs.writeFileSync(path, 'new');
      else assert.equal(fs.readFileSync(path, 'utf8'), 'new');
      return { text: 'Done' };
    };
    let savedBatch;
    const poll = async () => {
      while (!stopping) {
        const job = await device(offer);
        if (!job.id) continue;
        try {
          const value = job.op==='accountStatus' ? {claude:'Workstation account'} : await execute(config, job, new AbortController().signal, () => {}, infer);
          if(job.op==='turn' && value.patch?.changes?.length)savedBatch=value.patch;
          await device({ kind: 'result', id: job.id, value });
        } catch (e) {
          await device({ kind: 'result', id: job.id, error: e.message });
        }
      }
    };
    poll().catch((e) => {
      if (!stopping) failure = e;
    });
    const wait = async (fn) => {
      for (let i = 0; i < 200; i++) {
        if (failure) throw failure;
        const value = await fn();
        if (value) return value;
        await new Promise((r) => setTimeout(r, 20));
      }
      throw Error('Timed out');
    };
    await wait(async () => (await api('state')).companion.online);
    const project = {
      title: 'Example',
      root: 'mac:example',
      permission: 'review',
      connections: ['mac-freecad'],
    };
    const save = (p) => api('project', { project: p, confirmFolder: p.root });
    await assert.rejects(save({ ...project, root: 'mac:other' }), /online Mac folder/);
    await assert.rejects(save({ ...project, permission: 'trusted' }), /reviewed access/);
    const p = await save(project);
    const guest = await post('/add-profile', { id: 'default', pin: '0885', newPin: '0789', name: 'Guest' });
    await post('/login', { id: guest.id, pin: '0789' });
    const h = { 'x-meetup-profile': guest.id };
    assert.equal((await api('state', {}, h)).companion, undefined);
    await assert.rejects(api('project', { project, confirmFolder: project.root }, h), /online Mac/);
    await post('/login', { id: 'default', pin: '0885' });
    const { id: room } = await api('new', { project: p.id });
    assert.equal((await api('providerHealth',{room,device:'mac'})).claude.status,'Workstation account');
  const gitRequest = { room, project: p.id, workspaceKey: p.workspaceKey };
    for (const op of ['gitFetch', 'gitFiles', 'gitPreview', 'gitCommit', 'gitPush'])
      await assert.rejects(api(op, gitRequest), /Confirm Git access/);
    await assert.rejects(api('gitAdvance', { ...gitRequest, confirm: true, workspaceKey: 'old' }), /project changed/);
    assert.deepEqual((await api('inventory', { room })).files, ['sample.js']);
    const turn = {
      room,
      workspaceKey: p.workspaceKey,
      access: 'build',
      mode: 'team',
      text: '@chatgpt @claude update #sample.js',
    };
    assert.match((await api('context', turn)).prompt, /macFreeCAD.list_documents/);
    await api('send', turn);
    const chat = await wait(async () => {
      const c = await api('chat', { room });
      return !c.busy && c;
    });
    const [user, builder, review] = chat.messages;
    assert.equal(user.files[0].text, 'old');
    assert.equal(builder.status, 'done', builder.error);
    assert.equal(review.status, 'done', review.error);
    assert.equal(calls, 2);
    assert.equal(builder.patch.sourceSnapshot, review.snapshot);
    assert.equal(fs.readFileSync(file, 'utf8'), 'old');
    const patch = (opts) => api('patch', { room, id: builder.id, ...opts });
    assert.match((await patch()).diff, /\+new/);
    fs.writeFileSync(file, 'other');
    await assert.rejects(patch({ confirm: true, reverse: false }), /changed/);
    fs.writeFileSync(file, 'old');
    await patch({ confirm: true, reverse: false });
    assert.equal(fs.readFileSync(file, 'utf8'), 'new');
    const inspect=()=>execute(config,{op:'inspectWrite',root:p.root,project:p.id,args:{batch:savedBatch}},new AbortController().signal);
    assert.equal((await inspect()).match,'applied');
    await patch({ confirm: true, reverse: true });
    assert.equal((await inspect()).match,'original');
    assert.equal(fs.readFileSync(file, 'utf8'), 'old');
    await api('send',{...turn,mode:'worktrees',text:'@chatgpt @claude Implement separate files'});
    const combined=await wait(async()=>{const c=await api('chat',{room});return !c.busy&&c});
    const merged=combined.messages.find(m=>m.id===combined.draftId);
    assert.ok(merged, JSON.stringify(combined.messages.map(m=>m.error)));
    assert.equal(merged.patch.files.length,2);
    await api('patch',{room,id:merged.id,confirm:true,reverse:false});
    assert.equal(fs.readFileSync(join(local,'claude.js'),'utf8'),'claude');
    await api('patch',{room,id:merged.id,confirm:true,reverse:true});
    assert.ok(!fs.existsSync(join(local,'claude.js')));
    const run = (op, args) =>
      execute(config, { op, args, project: p.id, root: p.root, write: true }, new AbortController().signal);
    await assert.rejects(run('cad', { name: 'execute_code' }), /Unknown/);
    await assert.rejects(run('apply', { batch: { root: p.root, project: p.id, changes: [] } }), /proposal/);
    await assert.rejects(run('read', { tool: 'files.read', args: { path: '../private' } }), /relative/);
    if(process.platform==='darwin'){
      fs.writeFileSync(join(local,'package.json'), JSON.stringify({scripts:{test:'node verify.js',build:'node --check verify.js'}}));
      fs.writeFileSync(join(local,'verify.js'),"if(require('node:fs').readFileSync('sample.js','utf8')!=='new')process.exit(1)");
      const withChecks=await save({...p,autoCheck:true});
      await api('send',{...turn,mode:'parallel',text:'@chatgpt Update sample.js'});
      const checked=await wait(async()=>{const c=await api('chat',{room});return !c.busy&&c});
      const result=checked.messages.findLast(m=>m.patch);
      assert.equal(result.patch.check?.ok,true,result.warning);
      assert.equal(result.patch.state,'pending');
      assert.equal(fs.readFileSync(file,'utf8'),'old');
      const apply=()=>api('patch',{room,id:result.id,confirm:true,reverse:false});
      fs.writeFileSync(join(local,'other.js'),'drift');
      await assert.rejects(apply(),/changed/);
      fs.unlinkSync(join(local,'other.js'));
      await apply();
      assert.equal(fs.readFileSync(file,'utf8'),'new');
      fs.writeFileSync(file,'old');
      config.shares.example.trusted=true;
      offer.shares[0].trusted=true;
      await api('inventory',{room});
      await wait(async()=> (await api('state')).companion.shares[0].trusted);
      const trusted=await save({...withChecks,permission:'trusted'});
      assert.ok(trusted.autoCheck);
      await api('send',{...turn,workspaceKey:trusted.workspaceKey,mode:'parallel',text:'@chatgpt Fix sample.js'});
      const auto=await wait(async()=>{const c=await api('chat',{room});return !c.busy&&c});
      const applied=auto.messages.findLast(m=>m.patch);
      assert.equal(applied.patch.state,'applied',applied.warning);
      assert.equal(applied.patch.check.ok,true);
      assert.equal(fs.readFileSync(file,'utf8'),'new');
      offer.shares[0].trusted=false;
    }
    config.shares.example.write = false;
    await assert.rejects(run('gitAdvance', { confirm: true }), /read only/);
    for (const op of ['gitFetch', 'gitFiles', 'gitPreview', 'gitCommit', 'gitPush'])
      await assert.rejects(run(op, { confirm: true }), /read only/);
    await assert.rejects(run('turn', { mode: 'build' }), /read only/);
    stopping = true;
    await api('revokeMac', { confirm: true });
    await assert.rejects(device(offer), /403/);
    await assert.rejects(api('send', turn), /offline/);
  },
);

test('only scoped Mac reads qualify for the read-only project exception', async () => {
  const { catalog } = await import('../tools.mjs');
  const cad = { id: 'mac-freecad', name: 'macFreeCAD', tools: offer.tools };
  const ordinary = { ...cad, id: 'other', name: 'other' };
  const project = { root: 'mac:example', permission: 'read', write: false,
    connections: [cad.id, ordinary.id], mcpParticipants: ['claude'] };
  const tools = (who, scoped) => catalog(project, [cad, ordinary], 'plan', who, scoped)
    .map(t => t.name).filter(name => !name.startsWith('files.'));
  assert.deepEqual(tools('claude', cad), ['macFreeCAD.list_documents']);
  assert.deepEqual(tools('claude'), []);
  assert.deepEqual(tools('chatgpt', cad), []);
  project.connections = [ordinary.id];
  assert.deepEqual(tools('claude', cad), []);
});

test('legacy Mac polls do not expose unscoped FreeCAD tools', async () => {
  const bridge = createBridge('');
  const poll = bridge.exchange({ ...offer, scopedCad: undefined }, new EventEmitter());
  assert.deepEqual(bridge.info().tools, []);
  bridge.stop();
  await poll;
});
