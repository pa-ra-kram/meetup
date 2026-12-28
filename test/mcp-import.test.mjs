import test from 'node:test';
import assert from 'node:assert/strict';
import { scanServers, linkedSettings, filterTools } from '../mcp-import.mjs';

test('scan previews omit credentials, disabled entries, project overrides and provider diagnostics', async () => {
  const read = async source => {
    if (source === 'Codex') return [
      { name: 'off', enabled: false, transport: { command: '/example' } },
      { name: 'service', enabled: true, transport: { type: 'streamable_http',
        url: 'https://example.org/secret-path?auth=secret', bearer_token_env_var: 'KEY',
        http_headers: { Tenant: 'secret-tenant' }, env_http_headers: { SecretHeader: 'KEY' } } },
    ];
    if (source === 'Claude Desktop') throw Error('secret data');
    return {
      projects: { local: { mcpServers: { hidden: {} } } },
      disabledMcpServers: ['ignored'],
      mcpServers: {
        ignored: {}, local: { command: '/example', args: ['secret-argument'], env: { TOKEN: 'secret-variable' } },
        sse: { type: 'sse', url: 'https://example.org' },
        invalid: { url: 'http://example.org' },
      },
    };
  };
  const env = { KEY: 'secret-value' };
  const { groups } = await scanServers(read, env);
  assert.doesNotMatch(JSON.stringify(groups), /secret|hidden|ignored|"off"/i);
  assert.ok(groups[2].error);
  assert.equal(groups[1].servers.length, 3);
  assert.ok(groups[1].servers.slice(1).every(x => x.error && !x.revision));
  const http = groups[0].servers[0];
  assert.equal(http.target, 'https://example.org - 3 headers');
  assert.deepEqual((await linkedSettings(http, read, env)).headers,
    { tenant: 'secret-tenant', secretheader: 'secret-value', authorization: 'Bearer secret-value' });
  assert.deepEqual((await linkedSettings(groups[1].servers[0], read, env)).env, { TOKEN: 'secret-variable' });
  await assert.rejects(linkedSettings(http, read, {}), /Scan and reconnect/);
  await assert.rejects(linkedSettings(http, read, { KEY: 'rotated' }), /Scan and reconnect/);
});

test('linked stdio settings pin options and tool restrictions, and stop working when disabled', async () => {
  const row = { name: 'fixture', enabled: true, enabled_tools: ['a','b'], disabled_tools: ['b'],
    transport: { type: 'stdio', command: '/example', args: ['one'], env_vars: ['KEY'], cwd: '/project' } };
  const read = async source => source === 'Codex' ? [row] : {};
  const env = { KEY: 'value', UNRELATED: 'private' };
  const link = (await scanServers(read, env)).groups[0].servers[0];
  const settings = await linkedSettings(link, read, env);
  assert.deepEqual(settings.env, { KEY: 'value' });
  assert.equal(settings.cwd, '/project');
  assert.deepEqual(filterTools(['a','b','c'].map(name => ({ name })), settings), [{ name: 'a' }]);
  row.transport.args = ['two'];
  await assert.rejects(linkedSettings(link, read, env), /Scan and reconnect/);
  row.transport.args = ['one'];
  row.enabled = false;
  await assert.rejects(linkedSettings(link, read, env), /Scan and reconnect/);
});
