import fs from 'node:fs';
import { isAbsolute, relative, sep } from 'node:path';

const identifier = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const valid = value => typeof value === 'string' && identifier.test(value);
const operations = new Map([
  ['list_documents', []],
  ['get_objects', ['doc_name']],
  ...['get_object', 'get_properties', 'get_object_properties', 'get_dimensions', 'get_bounding_box']
    .map(name => [name, ['doc_name', 'obj_name']]),
]);

function catalog(tools) {
  const result = [];
  for (const [name, fields] of operations) {
    const found = tools.filter(t => t.name === name);
    if (found.length !== 1) continue;
    const { inputSchema: schema, annotations } = found[0];
    if (annotations?.destructiveHint || annotations?.readOnlyHint === false ||
        schema?.type !== 'object' ||
        fields.some(key => schema.properties?.[key]?.type !== 'string') ||
        (schema.required || []).some(key => !fields.includes(key) && key !== 'include_screenshot')) continue;
    result.push({
      name, annotations: { readOnlyHint: true },
      description: 'Inspect saved FreeCAD documents in this Mac share. Use internal names. Requires structured document identity.',
      inputSchema: { type: 'object', additionalProperties: false, required: fields,
        properties: Object.fromEntries(fields.map(key => [key, { type: 'string', pattern: identifier.source }])) },
    });
  }
  return result.some(t => t.name === 'list_documents') ? result : [];
}

function consistent(row, keys) {
  const values = keys.filter(key => row && Object.hasOwn(row, key)).map(key => row[key]);
  if (values.some(value => value !== values[0])) requireIdentity();
  return values[0];
}

const documentName = row => consistent(row, ['Name', 'name', 'doc_name']);

function identity(row, root, allowed) {
  const name = documentName(row);
  const file = consistent(row, ['FileName', 'file_name', 'path']);
  if (!valid(name) || typeof file !== 'string' || !isAbsolute(file) || !/\.fcstd$/i.test(file)) return;
  try {
    const path = relative(root, file);
    if (!path || path === '..' || path.startsWith('..' + sep) || isAbsolute(path) ||
        !path.split(sep).every(allowed) || fs.realpathSync(file) !== file) return;
    const stat = fs.statSync(file);
    if (stat.isFile() && stat.nlink === 1) return { name, file, dev: stat.dev, ino: stat.ino };
  } catch {
    // Unavailable documents are never included in the result.
  }
}

function requireIdentity() {
  throw Error('FreeCAD requires an unambiguous saved document in this share and structured document identity.');
}

function decode(response, limit) {
  if (response.isError || Buffer.byteLength(JSON.stringify(response)) > limit)
    throw Error('Invalid or oversized FreeCAD response.');
  if (response.structuredContent) return response.structuredContent;
  if (response.content?.length === 1 && response.content[0].type === 'text') {
    try { return JSON.parse(response.content[0].text); } catch { /* Do not echo raw text. */ }
  }
  requireIdentity();
}

// Return only internal names, type IDs and numeric measurements. Omit labels,
// arbitrary strings, external links, paths, screenshots and server metadata.
function projectObject(obj) {
  const name = consistent(obj, ['Name', 'name', 'obj_name']);
  if (!valid(name)) throw Error('Missing FreeCAD object identity.');
  const result = { name };
  const type = obj.TypeId ?? obj.type;
  if (typeof type === 'string' && /^[A-Za-z_]+::[A-Za-z_0-9]+$/.test(type)) result.type = type;
  for (const [key, values] of Object.entries({
    properties: obj.properties ?? obj.Properties,
    dimensions: obj.dimensions,
    bounding_box: obj.bounding_box ?? obj.BoundBox ?? obj.Shape?.BoundBox,
  })) {
    if (!values || typeof values !== 'object' || Array.isArray(values)) continue;
    const entries = Object.entries(values).filter(([k, v]) => valid(k) &&
      (Number.isFinite(v) || typeof v === 'boolean' ||
        (typeof v === 'string' && /^-?\d+(?:\.\d+)? ?(?:mm|cm|m|deg|rad)$/.test(v))));
    if (entries.length) result[key] = Object.fromEntries(entries);
  }
  return result;
}

async function inspect(name, input, call, root, allowed) {
  const listing = await call('list_documents', {});
  const rows = listing?.documents ?? listing;
  if (!Array.isArray(rows)) requireIdentity();
  const documents = new Map();
  for (const row of rows) {
    const key = documentName(row);
    if (!valid(key)) requireIdentity();
    documents.set(key, documents.has(key) ? undefined : identity(row, root, allowed));
  }
  if (name === 'list_documents') {
    const names = [...documents.values()].filter(Boolean).map(doc => doc.name);
    // Do not disclose whether another project's documents are open.
    return { documents: names };
  }
  const before = documents.get(input.doc_name);
  if (!before) requireIdentity();
  const data = await call(name, input);
  // A name can be reused between calls. Require the result itself to identify its source.
  const after = identity(data?.document ?? data, root, allowed);
  if (!after || Object.keys(before).some(k => before[k] !== after[k])) requireIdentity();
  if (name === 'get_objects') {
    if (!Array.isArray(data.objects)) throw Error('Invalid FreeCAD object list.');
    return { document: before.name, objects: data.objects.map(projectObject) };
  }
  const object = projectObject(data.object ?? data);
  if (object.name !== input.obj_name) throw Error('FreeCAD object changed.');
  const key = { get_properties: 'properties', get_object_properties: 'properties',
    get_dimensions: 'dimensions', get_bounding_box: 'bounding_box' }[name];
  if (key && !object[key]) throw Error('Unsupported FreeCAD measurement format.');
  return { document: before.name, object: key ? { name: object.name, [key]: object[key] } : object };
}

const adapters = new Map([
  ['freecad', { operations, catalog, inspect, timeout: 25000, maxBytes: 512000, outputBytes: 80000 }],
]);

export async function localMcp(id, config, session, request) {
  const adapter = adapters.get(id);
  if (!adapter || !config[id] || (request && request.share[id] !== true))
    throw Error('Unknown or disabled Mac adapter.');
  const { name, input = {} } = request?.args ?? {};
  const fields = adapter.operations.get(name);
  if (request && (!fields || !input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(k => !fields.includes(k)) || fields.some(k => !valid(input[k]))))
    throw Error('Unknown Mac operation or invalid arguments.');
  const deadline = AbortSignal.timeout(adapter.timeout);
  const signal = request ? AbortSignal.any([deadline, request.signal]) : deadline;
  signal.throwIfAborted();
  return session({ name: id, command: config[id], args: [] }, signal, async client => {
    const tools = [];
    let cursor;
    do {
      const page = await client.listTools({ cursor }, { signal });
      tools.push(...page.tools);
      cursor = page.nextCursor;
      if (tools.length > 300 || (cursor && !page.tools.length)) throw Error('Invalid Mac tool catalog.');
    } while (cursor);
    const available = adapter.catalog(tools);
    if (!request) return available;
    if (!available.some(t => t.name === name)) throw Error('Mac tool unavailable.');
    // Older MCP builds return only document names. A locally enabled, fixed
    // inspection runs on the GUI thread. No code, paths or expressions are
    // accepted from the bridge. Only an identifier validated above can vary.
    let legacy = false;
    async function inspectLegacy(tool, args) {
      if (!['list_documents','get_objects','get_object'].includes(tool)) requireIdentity();
      const query = [args.doc_name || '', args.obj_name || ''];
      if (query.some(v => v !== '' && !valid(v))) requireIdentity();
      const code = [
        'import json as _meetup_json',
        'def _meetup_read(app, encode, doc, obj):',
        '    def identity(d): return dict(Name=d.Name, FileName=d.FileName)',
        '    if not doc: return [identity(d) for d in app.listDocuments().values()]',
        '    d = app.getDocument(doc)',
        '    if not obj: return dict(document=identity(d), objects=[dict(Name=o.Name, TypeId=o.TypeId) for o in d.Objects])',
        '    o = d.getObject(obj)',
        '    info = dict(Name=o.Name, TypeId=o.TypeId)',
        '    if hasattr(o, "Shape") and not o.Shape.isNull():',
        '        box = o.Shape.BoundBox',
        '        info["BoundBox"] = {k:getattr(box,k) for k in ("XMin","YMin","ZMin","XMax","YMax","ZMax","XLength","YLength","ZLength")}',
        '    return dict(document=identity(d), object=info)',
        'print("MEETUP_READ=" + _meetup_json.dumps(_meetup_read(FreeCAD, _meetup_json, *' + JSON.stringify(query) + ')))',
      ].join('\n');
      const answer = await client.callTool({name:'execute_code',arguments:{code,include_screenshot:false}},undefined,{signal});
      const line = answer.content?.[0]?.text?.trim().split('\n').at(-1)?.replace(/^Output: /,'');
      if (answer.isError || !line?.startsWith('MEETUP_READ=') || Buffer.byteLength(line)>adapter.maxBytes) requireIdentity();
      try { return JSON.parse(line.slice('MEETUP_READ='.length)); } catch { requireIdentity(); }
    }
    const call = async (tool, args) => {
      if (legacy) return inspectLegacy(tool,args);
      signal.throwIfAborted();
      const schema = tools.find(t => t.name === tool).inputSchema;
      const params = Object.fromEntries(adapter.operations.get(tool).map(k => [k, args[k]]));
      if (schema.properties?.include_screenshot) params.include_screenshot = false;
      const result = await client.callTool({ name: tool, arguments: params }, undefined, { signal });
      signal.throwIfAborted();
      const value = decode(result, adapter.maxBytes);
      if (tool==='list_documents' && Array.isArray(value) && value.length && value.every(valid) &&
          request.share.identityRead === true && tools.some(t=>t.name==='execute_code' && t.inputSchema?.properties?.include_screenshot)) {
        legacy=true;
        return inspectLegacy(tool,args);
      }
      return value;
    };
    const text = JSON.stringify(await adapter.inspect(name, input, call, request.share.path, request.allowed));
    if (Buffer.byteLength(text) > adapter.outputBytes) throw Error('Mac inspection output too large.');
    return text;
  });
}
