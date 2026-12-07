// The one model call: `claude -p` with the chosen model, on the person's Claude subscription (claude.ai login).
// Flags (see `claude --help`):
//   --safe-mode               no CLAUDE.md, skills, hooks, MCP servers, custom commands or agents
//   --setting-sources ""      no user/project/local settings, so no enabled plugins or mods (Claude mod reflect
//                             included) and no settings hooks; the login is not a setting, so it still works
//   --strict-mcp-config       no MCP servers from anywhere (none are passed)
//   --tools ""                no tools: the model can only answer
//   --no-session-persistence  no session file, so it never shows in Helper Desk, My setup or Reflect itself
//   --system-prompt           a one-line system prompt instead of Claude Code's default
//   --output-format stream-json --verbose: the first row (`system`/`init`) names `apiKeySource` and `model`
// Never `--bare`: it reads only ANTHROPIC_API_KEY (paid API), never the claude.ai login.
// The child's env drops ANTHROPIC_API_KEY and ANTHROPIC_AUTH_TOKEN, so a stray key can never switch billing to
// the API; an answer whose init row names any key source other than "none" is thrown away.
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expandHome } from './config.ts'
import type { Runner } from './run.ts'

/** Env vars that would make claude bill an API key instead of the subscription. */
export const API_KEY_VARS = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN']
/** Tests point this at a fake claude, so they never call the real model. */
export const CLAUDE_BIN_ENV = 'REFLECT_CLAUDE_BIN'
/** A model id the setting may hold: an alias or a full id, never anything a shell or flag parser could misread. */
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._\-[\]]{0,79}$/

export type ModelAnswer =
  | { ok: true; text: string; model: string; apiKeySource: string; durationMs: number }
  | { ok: false; reason: string }

export function claudeArgs(model: string, systemPrompt: string, prompt: string): string[] {
  return [
    '-p',
    '--model', model,
    '--safe-mode',
    '--setting-sources', '',
    '--strict-mcp-config',
    '--tools', '',
    '--no-session-persistence',
    '--system-prompt', systemPrompt,
    '--output-format', 'stream-json',
    '--verbose',
    prompt
  ]
}

/** The env for the child: the worker's own, without any API key. */
export function childEnv(env: Record<string, string | undefined>): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {}
  for (const [key, value] of Object.entries(env)) if (!API_KEY_VARS.includes(key)) out[key] = value
  return out
}

/** The claude program: the test override, the first path in reflect.json that exists, else `claude` on PATH. */
export function findClaude(paths: readonly string[], home: string, env: Record<string, string | undefined>): string {
  const override = env[CLAUDE_BIN_ENV]
  if (override) return override
  for (const path of paths) {
    const full = expandHome(path, home)
    if (existsSync(full)) return full
  }
  return 'claude'
}

/** The model the setting names: the custom id when one is set and valid, else the picked alias (default haiku). */
export function chosenModel(picked: unknown, custom: unknown, allowed: readonly string[]): string {
  const id = typeof custom === 'string' ? custom.trim() : ''
  if (id && MODEL_ID.test(id)) return id
  return typeof picked === 'string' && allowed.includes(picked) ? picked : (allowed[0] ?? 'haiku')
}

/** Reads the stream-json rows: the init row's key source and model, and the result row's text. */
export function parseStream(stdout: string): { text: string | null; model: string; apiKeySource: string; isError: boolean } {
  let model = ''
  let apiKeySource = ''
  let text: string | null = null
  let isError = false
  for (const line of stdout.split('\n')) {
    if (!line.trim()) continue
    let row: Record<string, unknown>
    try {
      row = JSON.parse(line) as Record<string, unknown>
    } catch {
      continue
    }
    if (row.type === 'system' && row.subtype === 'init') {
      model = typeof row.model === 'string' ? row.model : ''
      apiKeySource = typeof row.apiKeySource === 'string' ? row.apiKeySource : ''
    } else if (row.type === 'result') {
      isError = row.is_error === true || row.subtype !== 'success'
      text = typeof row.result === 'string' ? row.result : null
    }
  }
  return { text, model, apiKeySource, isError }
}

export type ModelCall = { model: string; systemPrompt: string; prompt: string; timeoutMs: number; claudePaths: readonly string[] }

/** Runs the model once in a fresh empty folder (removed after). Never throws. */
export async function askModel(run: Runner, call: ModelCall, home: string, env: Record<string, string | undefined>): Promise<ModelAnswer> {
  if (!MODEL_ID.test(call.model)) return { ok: false, reason: `not a model id: ${call.model}` }
  let cwd = ''
  try {
    cwd = mkdtempSync(join(tmpdir(), 'orca-reflect-'))
    const startedMs = Date.now()
    const result = await run(findClaude(call.claudePaths, home, env), claudeArgs(call.model, call.systemPrompt, call.prompt), {
      cwd,
      env: childEnv(env),
      timeoutMs: call.timeoutMs
    })
    const durationMs = Date.now() - startedMs
    if (result.timedOut) return { ok: false, reason: `no answer within ${Math.round(call.timeoutMs / 1000)} s` }
    const parsed = parseStream(result.stdout)
    if (parsed.apiKeySource && parsed.apiKeySource !== 'none') {
      return { ok: false, reason: `claude ran on an API key (${parsed.apiKeySource}), not the Claude login; answer dropped` }
    }
    if (result.code !== 0 || parsed.isError || parsed.text === null) {
      return { ok: false, reason: `claude failed (exit ${result.code}): ${(result.stderr || parsed.text || '').trim().slice(0, 200)}` }
    }
    return { ok: true, text: parsed.text, model: parsed.model || call.model, apiKeySource: parsed.apiKeySource || 'none', durationMs }
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) }
  } finally {
    if (cwd) {
      try {
        rmSync(cwd, { recursive: true, force: true })
      } catch {
        // A temp folder left behind is harmless.
      }
    }
  }
}
