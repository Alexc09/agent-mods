// The one seam for outside programs (the claude CLI, sqlite3): tests pass a fake that records the exact
// commands. stdin is closed, so a program never waits for input; a timeout kills it.
import { spawn } from 'node:child_process'

export type RunResult = { code: number | null; stdout: string; stderr: string; timedOut: boolean }
export type RunOptions = { cwd?: string; env?: Record<string, string | undefined>; timeoutMs: number }
export type Runner = (file: string, args: readonly string[], options: RunOptions) => Promise<RunResult>

/** Most output kept from a program; more is dropped (a model answer or a query is far smaller). */
const MAX_OUTPUT_CHARS = 4 * 1024 * 1024

export const nodeRunner: Runner = (file, args, options) =>
  new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let timedOut = false
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(file, args, { cwd: options.cwd, env: options.env, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (error) {
      resolve({ code: null, stdout: '', stderr: error instanceof Error ? error.message : String(error), timedOut: false })
      return
    }
    let isDone = false
    const finish = (code: number | null) => {
      if (isDone) return
      isDone = true
      clearTimeout(timer)
      resolve({ code, stdout, stderr, timedOut })
    }
    // On a timeout, answer at once: a grandchild may keep the pipes open after the kill.
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGKILL')
      finish(null)
    }, options.timeoutMs)
    child.stdout.on('data', (chunk) => {
      if (stdout.length < MAX_OUTPUT_CHARS) stdout += chunk.toString()
    })
    child.stderr.on('data', (chunk) => {
      if (stderr.length < MAX_OUTPUT_CHARS) stderr += chunk.toString()
    })
    child.on('error', (error) => {
      stderr = stderr || error.message
      finish(null)
    })
    child.on('close', (code) => finish(code))
  })
