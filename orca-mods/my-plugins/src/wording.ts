// Every sentence the panel shows about a tool's switch, in one place.

export const GROUP_LABELS = {
  claude: 'Claude mods',
  orca: 'Orca plugins',
  hermes: 'Hermes plugins',
  amp: 'Amp plugins',
} as const

export const FOOTNOTES = {
  claude: 'Off means off in every chat. Each mod applies a change when it next reads ~/.claude/mods/switches.json.',
  orca: 'Off stops the plugin at once. Orca asks for your approval before it runs a plugin again, so turn one back on in Orca: Settings, Plugins.',
  hermes: 'On or off as ~/.hermes/config.yaml says. Turn these on or off in Hermes itself.',
  amp: 'Listed only: turn these on or off in Amp itself.',
} as const

export const NOTES = {
  claudeNotSwitchable: 'No switch: this mod does not read ~/.claude/mods/switches.json.',
  claudeModsItself: 'Holds the switches of the other mods, so it has no switch of its own.',
  claudeOffInClaude: "Also turned off in Claude's own plugin list (/plugin).",
  claudeNotInstalled: 'Not installed in Claude: it is not in the my-mods marketplace list.',
  orcaNotLoaded: 'Not loaded in Orca yet.',
  orcaNeedsApproval: 'Orca waits for you to approve it again: Settings, Plugins.',
  orcaOnNeedsApproval: 'Orca must ask you before it runs this plugin again. Turn it on in Orca: Settings, Plugins.',
  selfConfirm: 'Turn off My plugins? This panel stops working until you turn it on again in Orca: Settings, Plugins.',
} as const

/** What the panel says when it finds no plugin of yours: where it looked, and every tool it does not read. */
export const EMPTY_TEXT =
  'No plugins of yours found. Looked in ~/.claude/mods/plugins, ~/.agents/plugins/orca-mods, ~/.hermes/plugins and ~/.config/amp/plugins. ' +
  'Codex, Antigravity and Kimi plugins are not read.'
