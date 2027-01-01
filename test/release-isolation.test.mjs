import fs from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import test from 'node:test';
import assert from 'node:assert/strict';

test('release rollback keeps installed packages and an oversized lock independent of checkout',async t=>{
  const tmp=fs.mkdtempSync(join(fs.realpathSync(tmpdir()),'release-test-'));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  process.env.MEETUP_HOME=join(tmp,'data');
  const {stageRelease}=await import('../releases.mjs');
  const root=join(tmp,'repo'),built=join(root,'dist');
  for(const d of ['src','dist','node_modules/pkg','node_modules/.bin'])fs.mkdirSync(join(root,d),{recursive:true});
  fs.mkdirSync(join(process.env.MEETUP_HOME,'work'),{recursive:true});
  for(const name of ['src/app.tsx','package.json','server.mjs','build.mjs','node_modules/pkg/index.js'])
    fs.writeFileSync(join(root,name),'original');
  const lock='x'.repeat(132000);
  fs.writeFileSync(join(root,'package-lock.json'),lock);
  fs.symlinkSync('../pkg/index.js',join(root,'node_modules/.bin/pkg'));
  for(const name of ['index.html','app.css','app.js','icon.svg'])fs.writeFileSync(join(built,name),'asset');
  const {id}=stageRelease(root,built);
  const dir=join(process.env.MEETUP_HOME,'releases',id);
  fs.writeFileSync(join(root,'node_modules/pkg/index.js'),'changed');
  assert.equal(fs.readFileSync(join(dir,'node_modules/.bin/pkg'),'utf8'),'original');
  assert.equal(fs.readFileSync(join(dir,'package-lock.json'),'utf8'),lock);
  fs.symlinkSync('../../server.mjs',join(root,'node_modules/.bin/external'));
  assert.throws(()=>stageRelease(root,built),/External dependency/);
});
