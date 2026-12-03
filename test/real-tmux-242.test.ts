import { execFileSync } from 'node:child_process'
import { expect, it } from 'vitest'
import { peekAgent, peekAgentRaw } from '../src/core/runtime.js'
import { writeAgent, writeRun } from '../src/core/runs.js'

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
  } finally {
    try { tmux(['kill-session', '-t', '=' + session]) } catch { /* already gone */ }
  }
})
