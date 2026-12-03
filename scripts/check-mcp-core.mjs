// Exercise the built CLI through real MCP stdio, not just unit helpers.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const coreNames = ['kill', 'list', 'list_providers', 'read', 'send_key', 'send_text', 'spawn', 'stop'].sort()

async function verifyTools(args, overrides, core) {
  const env = { ...process.env }
  delete env.REEVES_MCP_TOOLS
  Object.assign(env, overrides)
  const client = new Client({ name: 'core-tool-set-smoke', version: '1.0.0' }, { capabilities: {} })
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(process.cwd(), 'dist', 'cli.js'), 'mcp', ...args],
    env,
    stderr: 'pipe',
  })

  try {
    await client.connect(transport)
    const names = (await client.listTools()).tools.map(tool => tool.name)
    if (core) {
      assert.deepEqual(names.sort(), coreNames)
      const denied = await client.callTool({ name: 'doctor', arguments: {} })
      assert.equal(denied.isError, true)
      assert.match(denied.content[0].text, /--tools core/)
      assert.match(denied.content[0].text, /--tools all/)
    } else {
      assert.ok(names.length > coreNames.length)
      assert.ok(names.includes('doctor'))
    }
    const result = await client.callTool({ name: 'list_providers', arguments: {} })
    assert.notEqual(result.isError, true)
  } finally {
    await client.close()
  }
}

await verifyTools(['--tools', 'core'], {}, true)
await verifyTools([], { REEVES_MCP_TOOLS: 'core' }, true)
await verifyTools(['--tools', 'all'], { REEVES_MCP_TOOLS: 'core' }, false)
await verifyTools([], {}, false)
console.log('MCP core/full tool advertisement, CLI flag precedence and call guard verified')
