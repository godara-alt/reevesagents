// Real stdio verification of the built CLI.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const core = ['kill', 'list', 'list_providers', 'read', 'send_key', 'send_text', 'spawn', 'stop'].sort()
async function verify(args, overrides, expected, blocked) {
  const env = { ...process.env }
  delete env.REEVES_MCP_TOOLS
  Object.assign(env, overrides)
  const client = new Client({ name: 'exact-tool-smoke', version: '1.0.0' }, { capabilities: {} })
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(process.cwd(), 'dist', 'cli.js'), 'mcp', ...args],
    env,
    stderr: 'pipe',
  })
  try {
    await client.connect(transport)
    const tools = (await client.listTools()).tools
    const names = tools.map(tool => tool.name).sort()
    if (expected === null) {
      assert.equal(names.length, 39)
      assert.ok(names.includes('doctor'))
    } else {
      assert.deepEqual(names, [...expected].sort())
    }
    if (names.includes('list_providers')) {
      const result = await client.callTool({ name: 'list_providers', arguments: {} })
      assert.notEqual(result.isError, true)
    }
    if (blocked) {
      const result = await client.callTool({ name: blocked, arguments: {} })
      assert.equal(result.isError, true)
      assert.match(result.content[0].text, /--tools all/)
    }
    if (names.length === 0) {
      assert.equal((await client.listResources()).resources.length, 2)
    }
    console.log(JSON.stringify({ args, overrides, count: names.length, schemaChars: JSON.stringify(tools).length }))
  } finally {
    await client.close()
  }
}
await verify([], {}, null)
await verify(['--tools', 'core'], {}, core, 'doctor')
await verify([], { REEVES_MCP_TOOLS: 'core' }, core, 'doctor')
await verify(['--tools', 'all'], { REEVES_MCP_TOOLS: 'core' }, null)
await verify(['--tools', 'read'], {}, ['read'], 'doctor')
await verify([], { REEVES_MCP_TOOLS: 'send_text,send_key,send_key' }, ['send_key', 'send_text'], 'spawn')
await verify(['--tools', 'list_providers'], { REEVES_MCP_TOOLS: 'core' }, ['list_providers'], 'doctor')
await verify(['--tools', 'none'], {}, [], 'list_providers')
await verify([], { REEVES_MCP_TOOLS: 'none' }, [], 'list_providers')
console.log('MCP default, core, exact and zero-tool selections verified')
