import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
const server = new McpServer({ name: 'test', version: '1.0' });
server.registerTool('echo', { description: 'Test reply', annotations: { readOnlyHint: true } }, async () => ({
  content: [{ type: 'text', text: 'Fixture reply' }],
}));
await server.connect(new StdioServerTransport());
