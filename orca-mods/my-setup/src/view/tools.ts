// The cards for every tool but Claude Code: a Shared card (~/.agents) first where a tab has one, then one
// card per tool (Codex, Hermes, Gemini, Antigravity, Kimi, Amp, OpenCode, Orca). Names and counts only.
// Pure: tests run it in Node. render.ts places these around Claude Code's own cards.
import { dayFigures, esc, money } from '../mod/charts.ts'
import { countdown, dayTime } from '../mod/cron.ts'
import type { Inventory } from '../mod/types.ts'
import type { HookEvent, OtherTools, Part, PlanLimit, Snapshot, ToolJob, ToolsData, ToolUsage } from '../protocol.ts'
import type { TabId } from '../tabs.ts'
import { toolDays } from './costmix.ts'
import { SHORT, accent, button, dim, hide, label, line, list, orcaFirst, row, section, type UiState } from './parts.ts'

const ORCA_HOOK = 'Orca status hook'
const TOOLS_LOADING = 'Reading your other tools…'
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const THOUSAND = 1000

export const ORCA_HOOK_NOTE = `"${ORCA_HOOK}" = the hook Orca adds to each agent so it can show whether the agent is working or waiting.`
export const CODEX_COST_NOTE = "Estimate: Codex's logged tokens times OpenAI's API prices (scripts/codex-prices.json), not your plan's bill."
export const HERMES_COST_NOTE = 'Dollars Hermes logged itself for each session (its actual cost where known, else its own estimate).'
export const ANTIGRAVITY_COST_NOTE = 'Tokens only: Antigravity logs no dollar figure, and no Gemini price is guessed.'

/** The heading over one tool's cards, for tabs that show several tools. */
export const toolHead = (name: string) => `<div class="tool-head">${esc(name)}</div>`

/** "108M", "61K", "950". */
export function tokens(n: number): string {
  if (n >= THOUSAND ** 3) return `${(n / THOUSAND ** 3).toFixed(1)}B`
  if (n >= THOUSAND ** 2) return `${(n / THOUSAND ** 2).toFixed(n >= 10 * THOUSAND ** 2 ? 0 : 1)}M`
  if (n >= THOUSAND) return `${Math.round(n / THOUSAND)}K`
  return String(n)
}

const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`
/** "30 Nov" for a day in the past. */
const shortDate = (ms: number) => {
  const d = new Date(ms)
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`
}
const on = (isOn: boolean) => (isOn ? `<span class="on">on</span>` : `<span class="dim">off</span>`)
const nameRow = (name: string, right = '') => row(label(name, 120), right)
const names = (ui: UiState, key: string, list_: string[], empty: string) => list(ui, key, orcaFirst(list_), n => nameRow(n), empty)

/**
 * One reader's part of a card: what it drew, its "Could not read …" line, "not on this computer", or
 * the loading line before the first read.
 */
function part<T>(snap: Snapshot, got: Part<T> | undefined, missing: string, draw: (data: T) => string): string {
  if (!snap.tools && !got) return dim(snap.isReadingTools ? TOOLS_LOADING : 'Not read yet.')
  if (!got) return dim('Not read yet.')
  if (got.error) return line(hide(got.error, 400), 'error-text')
  if (got.data === null) return dim(esc(missing))
  return safely(() => draw(got.data!))
}

/**
 * Draws one card's body, or says it could not. A reader's data can come in an older shape than this panel
 * expects (for a moment while the plugin reloads, the panel and the worker run different versions); one
 * card then says so instead of a TypeError blanking the whole tab.
 */
export function safely(draw: () => string): string {
  try {
    return draw()
  } catch (failure) {
    return line(esc(`Could not draw this card: ${failure instanceof Error ? failure.message : String(failure)}. Refresh reads it again.`), 'error-text')
  }
}
const tools = (snap: Snapshot): Partial<ToolsData> => snap.tools ?? {}

/** "PreToolUse: guard.sh, format.sh" per event; Orca's own hook folded into one line. */
function hookLines(ui: UiState, key: string, events: HookEvent[]): string {
  const ours = events.flatMap(e => {
    const runs = e.runs.filter(r => r !== ORCA_HOOK)
    return runs.length ? [{ event: e.event, runs }] : []
  })
  const orcaOn = events.filter(e => e.runs.includes(ORCA_HOOK)).length
  return (
    list(ui, key, ours, e => row(label(e.event, 60), `<span class="dim">${label(e.runs.join(', '), 120)}</span>`), 'No hooks of your own.') +
    (orcaOn ? dim(esc(`${ORCA_HOOK} on ${plural(orcaOn, 'event')}.`)) : '')
  )
}

// ---------------------------------------------------------------- Shared cards

/** The Shared card for Skills, MCP and Hooks & settings; '' on other tabs. */
export function sharedCard(snap: Snapshot, ui: UiState, tab: TabId): string {
  const shared = tools(snap).shared
  const body = (draw: (s: NonNullable<NonNullable<ToolsData['shared']>['data']>) => string) => part(snap, shared, '~/.agents is not on this computer.', draw)
  if (tab === 'skills') {
    return section('shared-skills', 'Shared (~/.agents/skills)', body(s => {
      const off = new Set(s.skillsOff)
      return (
        dim(esc(`${plural(s.skills.length, 'skill')} in one folder that Claude Code, Codex and Gemini all read. Off = in skills-off.txt, off in every tool.`), 'about') +
        (s.skillsPerTool.length ? dim(esc(`Each tool decides for itself (skills-per-tool.txt): ${s.skillsPerTool.join(', ')}.`)) : '') +
        list(ui, 'shared-skills', orcaFirst([...s.skills.filter(n => !off.has(n)), ...s.skills.filter(n => off.has(n))]), n => nameRow(n, off.has(n) ? on(false) : ''), 'No shared skills.')
      )
    }))
  }
  if (tab === 'mcp') {
    return section('shared-mcp', 'Shared (~/.agents/mcp.json)', body(s => {
      const has = mcpOwners(snap)
      const unread = has.filter(h => h.names === null).map(h => h.tool)
      const row_ = (name: string) => {
        const missing = has.filter(h => h.names !== null && !h.names.has(name)).map(h => h.tool)
        return nameRow(name, missing.length ? accent(esc(`not in ${missing.join(', ')}`)) : `<span class="dim">in every tool</span>`)
      }
      const only = Object.entries(s.mcp.toolOnly).filter(([, v]) => v.length)
      return (
        dim(esc('MCP servers copied into each tool. "not in" = that tool\'s own config does not have it yet.'), 'about') +
        list(ui, 'shared-mcp', orcaFirst(s.mcp.servers), row_, 'No shared servers.') +
        (unread.length ? dim(esc(`Not checked in ${unread.join(', ')}: its list could not be read.`)) : '') +
        (s.mcp.off.length ? dim(esc(`Off everywhere: ${s.mcp.off.join(', ')}.`)) : '') +
        (only.length ? dim(esc(`Kept in one tool only: ${only.map(([tool, v]) => `${toolName(tool)}: ${v.join(', ')}`).join('; ')}.`)) : '')
      )
    }))
  }
  if (tab === 'hooks') {
    return section('shared-hooks', 'Shared (~/.agents/hooks)', body(s =>
      dim('Hook scripts kept once and run by several tools.', 'about') +
      list(ui, 'shared-hooks', orcaFirst(s.hooks, h => h.name), h => nameRow(h.name, h.usedBy.length ? `<span class="dim">${esc(h.usedBy.join(', '))}</span>` : accent('not used')), 'No shared hooks.') +
      s.problems.map(p => dim(hide(p, 300))).join(''),
    ))
  }
  return ''
}

const toolName = (key: string) => ({ claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini', antigravity: 'Antigravity', kimi: 'Kimi', amp: 'Amp' })[key] ?? key

/**
 * Which MCP server names each installed tool with its own MCP list has; null when that tool's list could not be
 * read. A tool not on this computer, or one that keeps no MCP list (Kimi without ~/.kimi/mcp.json, Amp without
 * amp.mcpServers), is left out, so "in every tool" means every tool that has a list.
 */
export function mcpOwners(snap: Snapshot): { tool: string; names: Set<string> | null }[] {
  const inv: Inventory | null = snap.claude.inventory
  const t = tools(snap)
  const o = t.others?.data
  const isHere = <T>(p: Part<T> | undefined) => !p || p.error !== '' || p.data !== null
  const set = (names: string[] | undefined) => (names ? new Set(names) : null)
  const owners: { tool: string; names: Set<string> | null; isIn: boolean }[] = [
    { tool: 'Claude Code', names: inv ? new Set(inv.mcp.map(i => i.name)) : null, isIn: true },
    { tool: 'Codex', names: set(t.codex?.data?.mcp.map(m => m.name)), isIn: isHere(t.codex) },
    { tool: 'Gemini', names: set(t.gemini?.data?.mcp), isIn: isHere(t.gemini) && t.gemini?.data?.isInstalled !== false },
    { tool: 'Antigravity', names: set(t.antigravity?.data?.mcp), isIn: isHere(t.antigravity) },
    { tool: 'Kimi', names: o?.kimi && 'mcp' in o.kimi && o.kimi.mcp ? new Set(o.kimi.mcp) : null, isIn: !!(o?.kimi && 'mcp' in o.kimi && o.kimi.mcp) },
    { tool: 'Amp', names: o?.amp && 'mcp' in o.amp && o.amp.mcp ? new Set(o.amp.mcp) : null, isIn: !!(o?.amp && 'mcp' in o.amp && o.amp.mcp) },
  ]
  return owners.filter(w => w.isIn).map(({ tool, names }) => ({ tool, names }))
}

// ---------------------------------------------------------------- per-tool cards for the setup tabs

/** The cards after Claude Code's on Agents, Mods & plugins, Skills, MCP and Hooks & settings. */
export function toolCards(snap: Snapshot, ui: UiState, tab: TabId): string {
  const t = tools(snap)
  const notHere = (tool: string) => `${tool} is not on this computer.`
  switch (tab) {
    case 'agents':
      return (
        section('codex-agents', 'Codex', part(snap, t.codex, notHere('Codex'), c => (c.agents.length ? names(ui, 'codex-agents', c.agents, '') : dim('No helper agent files (~/.codex/agents).'))))
      )
    case 'plugins':
      return (
        section('codex-plugins', 'Codex', part(snap, t.codex, notHere('Codex'), c => list(ui, 'codex-plugins', orcaFirst(onFirst(c.plugins), p => p.name), p => `<div class="item">${nameRow(p.name, on(p.isOn))}${dim(esc(`from ${p.from}`))}</div>`, 'No plugins.'))) +
        section('hermes-plugins', 'Hermes', part(snap, t.hermes, notHere('Hermes'), h => list(ui, 'hermes-plugins', orcaFirst(onFirst(h.plugins), p => p.name), p => nameRow(p.name, on(p.isOn)), 'No plugins.'))) +
        section('antigravity-plugins', 'Antigravity', part(snap, t.antigravity, notHere('Antigravity'), a => list(ui, 'antigravity-plugins', orcaFirst(onFirst(a.plugins), p => p.name), p => nameRow(p.name, on(p.isOn)), 'No plugins.'))) +
        section('amp-plugins', 'Amp', part(snap, t.others, '', o => (o.amp && 'plugins' in o.amp ? names(ui, 'amp-plugins', o.amp.plugins, 'No plugins.') : dim(o.amp ? hide(o.amp.error, 300) : notHere('Amp')))))
      )
    case 'skills':
      return (
        section('codex-skills', 'Codex', part(snap, t.codex, notHere('Codex'), c =>
          dim(esc(`Also reads the shared skills. ${plural(c.skillsOffCount, 'skill')} turned off in config.toml.`), 'about') +
          `<div class="strong">Its own (~/.codex/skills)</div>` + names(ui, 'codex-own', c.ownSkills, 'None.') +
          `<div class="strong sub-title">Built in</div>` + names(ui, 'codex-system', c.builtInSkills, 'None.'),
        )) +
        section('hermes-skills', 'Hermes', part(snap, t.hermes, notHere('Hermes'), h => {
          const total = h.skillCategories.reduce((a, c) => a + c.count, 0)
          return dim(esc(`${plural(total, 'skill')} in ${plural(h.skillCategories.length, 'group')} (~/.hermes/skills, archived ones not counted).`), 'about') +
            list(ui, 'hermes-skills', orcaFirst([...h.skillCategories].sort((a, b) => b.count - a.count), c => c.name), c => nameRow(c.name, `<span class="dim">${c.count}</span>`), '')
        })) +
        section('antigravity-skills', 'Antigravity', part(snap, t.antigravity, notHere('Antigravity'), a =>
          `<div class="strong">Its own (~/.gemini/config/skills)</div>` + names(ui, 'antigravity-own', orcaFirst(a.ownSkills ?? []), 'None.') +
          `<div class="strong sub-title">Built in, shipped with agy (~/.gemini/antigravity-cli/builtin/skills)</div>` + names(ui, 'antigravity-skills', orcaFirst(a.builtInSkills), 'None.'),
        ))
      )
    case 'mcp': {
      const shared = new Set(t.shared?.data?.mcp.servers ?? [])
      const sharedLine = (n: number) => (n ? dim(esc(`Plus ${plural(n, 'shared server')} (above).`)) : '')
      return (
        section('codex-mcp', 'Codex', part(snap, t.codex, notHere('Codex'), c => {
          const own = c.mcp.filter(m => !shared.has(m.name))
          return list(ui, 'codex-mcp', orcaFirst(onFirst(own), m => m.name), m => `<div class="item">${nameRow(m.name, on(m.isOn))}${dim(esc(m.kind))}</div>`, 'Only the shared servers.') + sharedLine(c.mcp.length - own.length)
        })) +
        section('gemini-mcp', 'Gemini', part(snap, t.gemini, notHere('Gemini'), g => {
          const own = g.mcp.filter(m => !shared.has(m))
          return names(ui, 'gemini-mcp', own, 'Only the shared servers.') + sharedLine(g.mcp.length - own.length)
        })) +
        section('antigravity-mcp', 'Antigravity', part(snap, t.antigravity, notHere('Antigravity'), a =>
          dim("Antigravity keeps its own list in ~/.gemini/config.", 'about') + names(ui, 'antigravity-mcp', a.mcp, 'No servers.'),
        ))
      )
    }
    case 'hooks':
      return hooksCards(snap, ui)
    default:
      return ''
  }
}

const onFirst = <T extends { isOn: boolean }>(l: T[]) => [...l.filter(i => i.isOn), ...l.filter(i => !i.isOn)]
/** The settings row whose value is a model id: shown as it is. Every other value goes through the secret filter. */
const MODEL_SETTING = 'Model'
const settingRows = (ui: UiState, key: string, settings: [string, string][]) =>
  list(ui, key, settings, ([k, v]) => row(label(k, 60), `<span class="dim">${k === MODEL_SETTING ? label(v, 60) : hide(v, 60)}</span>`), '')

function hooksCards(snap: Snapshot, ui: UiState): string {
  const t = tools(snap)
  const others = (draw: (o: NonNullable<NonNullable<ToolsData['others']>['data']>) => string) => part(snap, t.others, '', draw)
  return (
    section('codex-hooks', 'Codex', part(snap, t.codex, 'Codex is not on this computer.', c =>
      `<div class="strong">Hooks (~/.codex/hooks.json)</div>` + hookLines(ui, 'codex-hooks', c.hooks) +
      (c.problems ?? []).map(p => line(hide(p, 300), 'error-text')).join('') +
      (c.hasNotify ? dim('Also runs a notify command when a turn ends.') : '') +
      `<div class="strong sub-title">Settings (~/.codex/config.toml)</div>` + settingRows(ui, 'codex-settings', c.settings),
    )) +
    section('gemini-hooks', 'Gemini', part(snap, t.gemini, 'Gemini is not on this computer.', g =>
      `<div class="strong">Hooks (~/.gemini/settings.json)</div>` + hookLines(ui, 'gemini-hooks', g.hooks) +
      row('Model', `<span class="dim">${g.model ? label(g.model, 60) : 'not set (the CLI default)'}</span>`),
    )) +
    section('antigravity-settings', 'Antigravity', part(snap, t.antigravity, 'Antigravity is not on this computer.', a =>
      `<div class="strong">Hooks (~/.gemini/config/hooks.json)</div>` + hookLines(ui, 'antigravity-hooks', a.hooks) +
      `<div class="strong sub-title">Settings (~/.gemini/antigravity-cli/settings.json)</div>` + settingRows(ui, 'antigravity-settings', a.settings) +
      a.problems.map(p => dim(hide(p, 300))).join(''),
    )) +
    section('hermes-settings', 'Hermes', part(snap, t.hermes, 'Hermes is not on this computer.', h =>
      row('Model', `<span class="dim">${label([h.model, h.provider && `(${h.provider})`].filter(Boolean).join(' '), 80)}</span>`) +
      dim('Orca\'s status hook for Hermes is its orca-status plugin (Mods & plugins).'),
    )) +
    section('kimi-settings', 'Kimi', others(o => (o.kimi ? ('settings' in o.kimi ? settingRows(ui, 'kimi-settings', o.kimi.settings) : line(hide(o.kimi.error, 300), 'error-text')) : dim('Kimi is not on this computer.')))) +
    section('amp-settings', 'Amp', others(o => (o.amp ? ('threads' in o.amp ? ampSettings(ui, o.amp) : line(hide(o.amp.error, 300), 'error-text')) : dim('Amp is not on this computer.'))))
  )
}

/** Amp's settings by name (the allow-all switch in words, as Kimi's), and Orca's status hook, which Amp runs as a plugin. */
function ampSettings(ui: UiState, amp: Extract<NonNullable<OtherTools['amp']>, { threads: number }>): string {
  const orcaHook = amp.plugins.find(p => p.toLowerCase().startsWith('orca'))
  return (
    `<div class="strong">Settings (~/.config/amp/settings.json)</div>` +
    ((amp.settings ?? []).length ? settingRows(ui, 'amp-settings', amp.settings!) : dim('None set.')) +
    (amp.problems ?? []).map(p => line(hide(p, 300), 'error-text')).join('') +
    dim(esc(orcaHook ? `Orca's status hook for Amp is its ${orcaHook} plugin (Mods & plugins).` : "Orca's status hook is not in Amp's plugins."))
  )
}

// ---------------------------------------------------------------- Orca's own cards (first on every tab that has them)

/** Orca's cards on Agents, Mods & plugins and Hooks & settings; '' on other tabs. */
export function orcaCards(snap: Snapshot, ui: UiState, tab: TabId): string {
  const t = tools(snap)
  switch (tab) {
    case 'agents':
      return section('orca-agents', 'Orca', dim('The agents Orca can start in a workspace.', 'about') + part(snap, t.orcaAgents, '', a => list(ui, 'orca-agents', a, x => nameRow(x.name, x.isDefault ? accent('default') : ''), 'None found.')))
    case 'plugins':
      return section('orca-plugins', 'Orca', part(snap, t.orcaPlugins, '', p => {
        const mine = p.filter(x => x.isMine)
        const others = p.filter(x => !x.isMine)
        const draw = (x: (typeof p)[number]) => `<div class="item">${nameRow(x.name, on(x.isOn))}${dim(esc([x.version && `version ${x.version}`, x.kinds].filter(Boolean).join(' · ')))}</div>`
        return `<div class="strong">Yours</div>` + list(ui, 'orca-mine', mine, draw, 'None.') + `<div class="strong sub-title">From others</div>` + list(ui, 'orca-others', others, draw, 'None.')
      }))
    case 'hooks':
      return section('orca-hooks', "Orca's status hooks", dim(esc(ORCA_HOOK_NOTE), 'about') + part(snap, t.orcaHooks, '', hs =>
        list(ui, 'orca-hooks', hs, h => `<div class="item">${nameRow(h.agent, h.state === 'installed' ? on(true) : accent('partly'))}${h.detail ? dim(hide(h.detail, 200)) : ''}</div>`, 'None installed.'),
      ))
    default:
      return ''
  }
}

// ---------------------------------------------------------------- Overview

function limitLine(l: PlanLimit): string {
  const windows = l.windows.map(w => `${w.label} ${Math.round(w.usedPercent)}%${w.resets ? `, resets ${w.resets}` : ''}`)
  return `<div class="item">${row(esc(l.provider), l.plan ? `<span class="dim">${label(l.plan, 40)}</span>` : '')}${windows.map(w => line(esc(w))).join('')}</div>`
}

/** Plan use from Orca's accounts: the plans that answered, then the rest behind Show more. */
export function limitsCard(snap: Snapshot, ui: UiState): string {
  return section('limits', 'Plan limits', part(snap, tools(snap).limits, '', limits => {
    const ok = limits.filter(l => l.isOk)
    const rest = limits.filter(l => !l.isOk)
    const isOpen = ui.expanded.has('limits-rest')
    return (
      dim('How much of each plan you used, as Orca last read it. % = share of that window used.', 'about') +
      `<div class="list">${ok.map(limitLine).join('') || dim('No plan answered.')}</div>` +
      (rest.length
        ? `<div class="nav left-nav">${button('more', 'limits-rest', isOpen ? 'Hide' : `Show ${rest.length} not signed in`)}</div>` +
          (isOpen ? rest.map(l => row(esc(l.provider), `<span class="dim">${hide(l.error || 'not available', 80)}</span>`)).join('') : '')
        : '')
    )
  }))
}

/**
 * The Overview's tool cards: Orca's line on its own card (first on the tab), and one line per other tool (its
 * model, what it has, and its use this plan week) on the Other tools card, which goes after Claude Code's.
 */
export function overviewToolCards(snap: Snapshot): { orca: string; others: string } {
  const t = tools(snap)
  const u = snap.usage
  const week = (p: Part<ToolUsage> | undefined) => (p?.data ? ` · ${p.data.cost || !p.data.tokens ? money(p.data.cost) : `${tokens(p.data.tokens)} tokens`} this week` : '')
  const lineFor = (name: string, got: Part<unknown> | undefined, words: () => string) =>
    row(`<span class="strong">${esc(name)}</span> <span class="dim">${got?.error ? 'could not read' : got && got.data === null ? 'not installed' : got ? wordsOrNot(words) : '…'}</span>`)
  // A line whose data has an older shape (see safely) says so; the other lines still draw.
  const wordsOrNot = (words: () => string) => {
    try {
      return esc(words())
    } catch {
      return 'could not draw this line, Refresh reads it again'
    }
  }
  if (!snap.tools) {
    const waiting = dim(snap.isReadingTools ? TOOLS_LOADING : 'Not read yet.')
    return { orca: section('orca', 'Orca', waiting), others: section('tools', 'Other tools', waiting) }
  }
  const o = t.others?.data
  const orca = section('orca', 'Orca',
    lineFor('Orca', t.orcaPlugins, () => `${plural(t.orcaPlugins!.data!.length, 'plugin')}${t.orcaAgents?.data ? ` · ${plural(t.orcaAgents.data.length, 'agent')}` : ''}`),
  )
  const others = section('tools', 'Other tools',
    lineFor('Codex', t.codex, () => {
      const c = t.codex!.data!
      const model = c.settings.filter(([k]) => k === 'Model' || k === 'Effort').map(([, v]) => v).join(' ')
      return `${model} · ${plural(c.mcp.length, 'MCP server')} · ${plural(c.plugins.length, 'plugin')}${week(u?.codex)}`
    }) +
    lineFor('Hermes', t.hermes, () => {
      const h = t.hermes!.data!
      return `${h.model} · ${plural(h.skillCategories.reduce((a, c) => a + c.count, 0), 'skill')}${week(u?.hermes)}`
    }) +
    lineFor('Gemini', t.gemini, () => `${plural(t.gemini!.data!.mcp.length, 'MCP server')} · ${t.gemini!.data!.model || 'no model set'}`) +
    lineFor('Antigravity', t.antigravity, () => {
      const a = t.antigravity!.data!
      return [a.model, plural(a.conversations, 'chat')].filter(Boolean).join(' · ') + week(u?.antigravity)
    }) +
    lineFor('Kimi', t.others, () => (o?.kimi && 'sessions' in o.kimi ? `${plural(o.kimi.sessions, 'session')}${o.kimi.lastAt ? `, last ${shortDate(o.kimi.lastAt)}` : ''}` : o?.kimi ? 'could not read' : 'not installed')) +
    lineFor('Amp', t.others, () => (o?.amp && 'threads' in o.amp ? `${plural(o.amp.threads, 'thread')}${o.amp.lastAt ? `, last ${shortDate(o.amp.lastAt)}` : ''}` : o?.amp ? 'could not read' : 'not installed')) +
    lineFor('OpenCode', t.others, () => (o?.opencode && 'sessions' in o.opencode ? (o.opencode.sessions ? plural(o.opencode.sessions, 'session') : 'installed, no sessions') : o?.opencode ? 'could not read' : 'not installed')),
  )
  return { orca, others }
}

// ---------------------------------------------------------------- Cost

function usageBody(u: ToolUsage, note: string): string {
  const isTokens = u.kind === 'tokens'
  const days = dayFigures(toolDays(u), isTokens ? n => tokens(Math.round(n)) : money)
  const models = u.byModel.map(m => row(esc(m.model), accent(esc(isTokens ? `${tokens(m.tokens)} tokens` : m.isPriced ? `${tokens(m.tokens)} tokens  ${money(m.cost)}` : `${tokens(m.tokens)} tokens, no price`))))
  return (
    `<div class="total">${esc(isTokens ? `${tokens(u.tokens)} tokens` : money(u.cost))}</div>` +
    dim(esc(isTokens ? `this plan week${u.sessions ? ` · ${plural(u.sessions, 'conversation')}` : ''}` : `this plan week · ${tokens(u.tokens)} tokens`)) +
    dim(esc(note)) +
    dim(esc(days), 'figures') +
    (models.length ? `<div class="strong sub-title">By model</div>${models.slice(0, SHORT).join('')}` : dim('No use this plan week.')) +
    (u.unpriced.length && !isTokens ? dim(esc(`No price known for ${u.unpriced.join(', ')}: tokens only, counted as $0.`)) : '') +
    (u.sessionsWithoutCost ? dim(esc(`${u.sessionsWithoutCost} of ${plural(u.sessions ?? 0, 'session')} have no dollar figure in Hermes' log, so they count as $0.`)) : '') +
    // usage.py writes these lines itself: file paths and an error's type name, so the paths show whole.
    (u.problems ?? []).map(p => dim(label(p, 400))).join('')
  )
}

/** Codex, Hermes and Antigravity, after Claude Code's cards. */
export function usageCards(snap: Snapshot): string {
  const u = snap.usage
  const card = (key: 'codex' | 'hermes' | 'antigravity', title: string, note: string, missing: string) => {
    const got = u?.[key]
    const body = !got
      ? dim(snap.isReadingUsage ? 'Reading the logs…' : 'Not read yet.')
      : got.error
        ? line(hide(got.error, 400), 'error-text')
        : got.data === null
          ? dim(esc(missing))
          : usageBody(got.data, note)
    return section(`${key}-cost`, title, body)
  }
  return card('codex', 'Codex', CODEX_COST_NOTE, 'Codex is not on this computer.') + card('hermes', 'Hermes', HERMES_COST_NOTE, 'Hermes is not on this computer.') +
    card('antigravity', 'Antigravity', ANTIGRAVITY_COST_NOTE, 'Antigravity is not on this computer.')
}

// ---------------------------------------------------------------- Scheduled

/** One card per tool: active jobs soonest first, paused ones behind a button. */
export function toolJobsCard(key: string, title: string, about: string, got: Part<ToolJob[]> | undefined, ui: UiState, at: number, tz: number): string {
  if (!got) return ''
  if (got.error) return section(key, title, line(hide(got.error, 400), 'error-text'))
  const jobs = got.data ?? []
  if (!jobs.length) return ''
  const active = jobs.filter(j => j.isActive).sort((a, b) => (a.nextRunAt ?? Infinity) - (b.nextRunAt ?? Infinity))
  const paused = jobs.filter(j => !j.isActive).sort((a, b) => a.name.localeCompare(b.name))
  const isOpen = ui.expanded.has(`${key}-paused`)
  const draw = (j: ToolJob) =>
    `<div class="entry">` +
    row(label(j.name, 120), j.model ? `<span class="dim">${label(j.model, 40)}</span>` : '') +
    (j.isActive ? row(accent(esc(j.nextRunAt === null ? 'Next run not known' : `${dayTime(j.nextRunAt, tz)} · ${countdown(j.nextRunAt, at, tz)}`))) : '') +
    dim(hide(j.scheduleWords, 160)) +
    (j.lastRunAt !== null ? dim(esc(`Last run: ${dayTime(j.lastRunAt, tz)}${j.lastStatus ? ` (${j.lastStatus})` : ''}`)) : '') +
    (j.note ? dim(hide(j.note, 200)) : '') +
    `</div>`
  return section(key, title,
    dim(esc(about), 'about') +
    list(ui, `${key}-active`, active, draw, 'Nothing is set to run.') +
    (paused.length
      ? `<div class="nav left-nav">${button('more', `${key}-paused`, isOpen ? 'Hide paused' : `Show ${paused.length} paused`)}</div>` + (isOpen ? list(ui, `${key}-paused-list`, paused, draw, '') : '')
      : ''),
  )
}
