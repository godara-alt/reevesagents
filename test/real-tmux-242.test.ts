import { execFileSync } from 'node:child_process'
import { expect, it } from 'vitest'
import { peekAgent, peekAgentRaw } from '../src/core/runtime.js'
import { writeAgent, writeRun } from '../src/core/runs.js'

import { createElement } from 'react'
import { render } from 'ink-testing-library'
import { vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { RouterContext } from '../src/surfaces/tui/router.js'
import { ToastProvider } from '../src/surfaces/tui/contexts/ToastContext.js'
import { RunOutput } from '../src/surfaces/tui/screens/run/RunOutput.js'
import { AgentOutput } from '../src/surfaces/tui/screens/run/AgentOutput.js'
import type { RouterContextValue } from '../src/surfaces/tui/types.js'

vi.mock('ink', async () => {
  const actual = await vi.importActual<typeof import('ink')>('ink')
  return { ...actual, useWindowSize: () => ({ columns: 120, rows: 40 }) }
})

function tmux(args: string[]): string {
  return execFileSync('tmux', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

it('reads the requested tail from a real Linux tmux pane using the production driver', async () => {
  const session = 'reeves-real-peek'
  const runId = 'real-peek-run'
  const agentId = 'real-peek-agent'
  const now = new Date().toISOString()
  const workingDir = process.cwd()
  try {
    // No provider CLI or account is needed. The real pane emits deterministic
    // scrollback, then stays alive while the production runtime reads it.
    tmux(['new-session', '-d', '-s', session, '-x', '80', '-y', '24',
      "for i in $(seq 1 48); do printf 'line %02d\\n' \"$i\"; done; sleep 60"])
    const [windowId, paneId] = tmux(['list-panes', '-t', session, '-F', '#{window_id} #{pane_id}']).split(' ')
    writeRun({ id: runId, name: 'real tmux peek', status: 'running', tmux_session: session,
      reeves_window_id: windowId, reeves_pane_id: paneId, root_agent_id: agentId,
      working_dir: workingDir, preset_name: null, started_at: now, ended_at: null })
    writeAgent({ id: agentId, run_id: runId, nickname: 'fixture', provider: 'codex', model: '',
      role: 'root', working_dir: workingDir, task: '', task_status: 'working', task_note: '',
      tmux_session: session, tmux_window_id: windowId, tmux_pane_id: paneId,
      rc_enabled: false, permissions: 'ask', inbox: [], last_seen: Date.now(),
      started_at: now, ended_at: null })

    const capture = () => tmux(['capture-pane', '-p', '-e', '-S', '-5', '-t', paneId])
    await expect.poll(capture, { timeout: 10000 }).toContain('line 48')
    const original = capture()
    expect(original.split('\n').length).toBeGreaterThan(5)
    const expected = ['line 44', 'line 45', 'line 46', 'line 47', 'line 48'].join('\n')
    expect(peekAgent(agentId, 5)).toBe(expected)
    expect(peekAgent(agentId, 1)).toBe('line 48')
    expect(peekAgent(agentId, 0.5)).toBe('line 48')
    expect(peekAgent(agentId, 100)).toBe(Array.from({ length: 48 }, (_, i) => 'line ' + String(i + 1).padStart(2, '0')).join('\n'))
    expect(peekAgentRaw(agentId, 5)).toBe(original)
    console.log('Real tmux capture: ' + original.split('\n').length + ' lines; public peek: 5 lines; raw parser capture preserved.')

    // Check the exact CLI command from the issue using the built binary.
    const cli = (args: string[]) => execFileSync(process.execPath, ['dist/cli.js', ...args],
      { encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'pipe'] })
    const stdout = cli(['peek', agentId, '-n', '5'])
    expect(stdout.trim()).toBe(expected)
    expect(execFileSync('wc', ['-l'], { input: stdout, encoding: 'utf8' }).trim()).toBe('5')
    expect(JSON.parse(cli(['peek', agentId, '-n', '5', '--json'])).lines).toEqual(expected.split('\n'))
    const defaultTail = Array.from({ length: 20 }, (_, i) => 'line ' + String(i + 29).padStart(2, '0')).join('\n')
    expect(cli(['peek', agentId]).trim()).toBe(defaultTail)
    console.log('Built CLI: peek -n 5 | wc -l = 5; JSON and default 20 lines verified.')

    // Real MCP stdio transport, not a direct invocation of the handler.
    const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
    const client = new Client({ name: 'real-tmux-test', version: '1' }, { capabilities: {} })
    const transport = new StdioClientTransport({ command: process.execPath, args: ['dist/cli.js', 'mcp'], env, stderr: 'pipe' })
    try {
      await client.connect(transport)
      for (const [args, want] of [[{ agent_id: agentId, lines: 5 }, expected], [{ agent_id: agentId }, defaultTail], [{ agent_id: agentId, lines: 1 }, 'line 48']] as const) {
        const result = await client.callTool({ name: 'read', arguments: args })
        expect(result.isError).not.toBe(true)
        const content = result.content as Array<{ type: string; text: string }>
        expect(JSON.parse(content[0]!.text)).toBe(want)
      }
      console.log('MCP stdio read: 5, 1 and default 20 lines verified.')
    } finally {
      await client.close()
    }

    // Render the real TUI preview components against the same live registry/pane.
    // Only terminal dimensions are controlled; the runtime is not mocked.
    const router: RouterContextValue = {
      screen: 'RunOutput', push: vi.fn(), pop: vi.fn(), forward: vi.fn(),
      replace: vi.fn(), resetStack: vi.fn(), selectedRunId: runId,
      setSelectedRunId: vi.fn(), selectedAgentId: agentId, setSelectedAgentId: vi.fn(),
      selectedCheckName: null, setSelectedCheckName: vi.fn(), selectedWorkerIdx: null,
      setSelectedWorkerIdx: vi.fn(), canBack: true, canForward: false,
    }
    for (const Screen of [RunOutput, AgentOutput]) {
      const view = render(createElement(RouterContext.Provider, { value: router },
        createElement(ToastProvider, null, createElement(Screen))))
      try {
        await expect.poll(() => view.lastFrame() ?? '', { timeout: 3000 }).toContain('line 48')
        const frame = view.lastFrame() ?? ''
        if (Screen === RunOutput) {
          for (const line of expected.split('\n')) expect(frame).toContain(line)
          expect(frame).not.toContain('line 43')
        }
      } finally { view.unmount() }
    }
    console.log('Real TUI rendering: RunOutput last five lines and AgentOutput latest line verified.')
  } finally {
    try { tmux(['kill-session', '-t', '=' + session]) } catch { /* already gone */ }
  }
})
