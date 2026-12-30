import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { localMcp } from '../companion-mcp.mjs';

function fixture(t) {
  const doc = { Name: 'Wing', FileName: '/share/Wing.FCStd' };
  const other = { Name: 'Private', FileName: '/share-other/Secret.FCStd' };
  const share = { freecad: true, path: '/share', write: false };
  const input = { doc_name: 'Wing', obj_name: 'Rib' };
  const data = {
    list_documents: { documents: [doc, other, { Name: 'Unsaved' }] },
    get_object: { document: doc, object: {
      Name: 'Rib', Label: 'Private', properties: { Link: other.FileName, Length: '40 mm' },
      dimensions: { width: 10 }, BoundBox: { XMin: -1, XMax: 9 },
    } },
  };
  data.get_bounding_box = data.get_object;
  t.mock.method(fs, 'realpathSync', file => file === '/share/link.FCStd' ? other.FileName : file);
  t.mock.method(fs, 'statSync', () => ({ isFile: () => true, nlink: 1, dev: 1, ino: 2 }));
  const calls = [];
  const tools = [...Object.keys(data), 'execute_code'].map(name => ({
    name, inputSchema: { type: 'object', properties: name === 'list_documents' ? {} : {
      doc_name: { type: 'string' }, obj_name: { type: 'string' }, include_screenshot: { type: 'boolean' },
    } },
  }));
  const session = async (connection, signal, inspect) => inspect({
    listTools: async () => ({ tools }),
    async callTool(req, _, options) {
      assert.equal(options.signal, signal);
      calls.push(req);
      return { structuredContent: data[req.name], content: [{ type: 'image', data: 'private' }] };
    },
  });
  const run = (name, args = input) => localMcp('freecad', { freecad: '/local/command' }, session,
    name ? { args: { name, input: args }, share, signal: new AbortController().signal,
      allowed: part => !!part && !part.startsWith('.') } : undefined);
  return { run, input, doc, other, share, data, calls };
}

test('read-only adapter filters discovery, documents, screenshots and result fields', async t => {
  const { run, input, calls } = fixture(t);
  assert.deepEqual((await run()).map(t => t.name), ['list_documents', 'get_object', 'get_bounding_box']);
  assert.deepEqual(JSON.parse(await run('list_documents', {})), { documents: ['Wing'] });
  assert.deepEqual(JSON.parse(await run('get_object')), { document: 'Wing', object: {
    name: 'Rib', properties: { Length: '40 mm' }, dimensions: { width: 10 }, bounding_box: { XMin: -1, XMax: 9 },
  } });
  assert.deepEqual(calls.at(-1).arguments, { ...input, include_screenshot: false });
  assert.deepEqual(JSON.parse(await run('get_bounding_box')).object,
    { name: 'Rib', bounding_box: { XMin: -1, XMax: 9 } });
});

test('rejects unauthorized shares, mutations, extra arguments and unknown tools before calling', async t => {
  const { run, input, share, calls } = fixture(t);
  await assert.rejects(run('execute_code'));
  await assert.rejects(run('get_dimensions'));
  await assert.rejects(run('get_object', { ...input, include_screenshot: true }));
  await assert.rejects(run('get_object', { ...input, doc_name: '../Private' }));
  share.freecad = false;
  await assert.rejects(run('list_documents', {}));
  assert.equal(calls.length, 0);
});

test('rejects external, linked, ambiguous and unverifiable documents before object inspection', async t => {
  const { run, doc, other, data, calls } = fixture(t);
  for (const rows of [[other], ['Wing'], [doc, doc], [{ ...doc, FileName: '/share/link.FCStd' }],
    [{ ...doc, FileName: '/share/.hidden/Wing.FCStd' }]]) {
    data.list_documents.documents = rows;
    await assert.rejects(run('get_object'), /identity/);
  }
  assert.ok(calls.every(c => c.name === 'list_documents'));
});

test('document listing does not disclose the presence of unrelated documents', async t => {
  const { run, other, data } = fixture(t);
  for (const rows of [[], [other], [{ Name: 'Unsaved' }]]) {
    data.list_documents.documents = rows;
    assert.deepEqual(JSON.parse(await run('list_documents', {})), { documents: [] });
  }
});

test('contradictory document and object identities are rejected', async t => {
  const { run, doc, other, data, calls } = fixture(t);
  data.list_documents.documents = [{ ...doc, path: other.FileName }];
  await assert.rejects(run('get_object'), /identity/);
  assert.equal(calls.length, 1);
  data.list_documents.documents = [doc];
  data.get_object.document = { ...doc, doc_name: other.Name };
  await assert.rejects(run('get_object'), /identity/);
  data.get_object.document = doc;
  data.get_object.object.obj_name = 'AnotherRib';
  await assert.rejects(run('get_object'), /identity/);
});

test('rejects swapped and missing response identities, wrong object and oversized responses', async t => {
  const { run, doc, other, data } = fixture(t);
  for (const document of [other, { ...doc, FileName: other.FileName }, undefined]) {
    data.get_object.document = document;
    await assert.rejects(run('get_object'), /identity/);
  }
  data.get_object.document = doc;
  data.get_object.object.Name = 'Other';
  await assert.rejects(run('get_object'), /changed/);
  data.get_object.payload = 'x'.repeat(512001);
  await assert.rejects(run('get_object'), /oversized/);
});

test('legacy CAD compatibility requires local opt-in and preserves share identity', async t=>{
  const {run,share,data,doc,calls}=fixture(t);
  data.list_documents=['Wing'];
  await assert.rejects(run('list_documents',{}),/identity/);
  share.identityRead=true;
  // A server lacking the screenshot control cannot be used for fixed reads.
  await assert.rejects(run('get_object',{doc_name:'Wing;quit()',obj_name:'Rib'}), /invalid/);
  const session=async (_,signal,inspect)=>inspect({
    listTools:async()=>({tools:['execute_code','list_documents','get_object'].map(name=>({name,inputSchema:{type:'object',properties:{include_screenshot:{type:'boolean'},doc_name:{type:'string'},obj_name:{type:'string'}}}}))}),
    callTool:async ({name,arguments:a})=>{
      if(name==='list_documents') return {content:[{type:'text',text:'["Wing"]'}]};
      assert.equal(a.include_screenshot,false);
      assert.match(a.code,/def _meetup_read/);
      return {content:[{type:'text',text:'Output: MEETUP_READ='+JSON.stringify(a.code.includes('"Rib"')?data.get_object:[doc])}]};
    }
  });
  const result=await localMcp('freecad',{freecad:'local'},session,{share,allowed:()=>true,signal:new AbortController().signal,args:{name:'get_object',input:{doc_name:'Wing',obj_name:'Rib'}}});
  assert.equal(JSON.parse(result).object.name,'Rib');
  assert.ok(!result.includes('/share/'));
});
