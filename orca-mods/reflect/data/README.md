# Reflect's editable files

The worker reads these once when it starts. A bad file never stops it: it logs the problem
(see it with `orca plugin logs <key>`; `orca plugin list` shows the key) and Reflect makes no offers until the file is fixed.

## reflect.json

- `hints`: the cheap first pass. A message goes to the model only when one of
  these regular expressions (case-insensitive) matches it. Each must compile as a JavaScript RegExp.
- `correctionMaxChars`: longer messages are skipped (not corrections). `replyMaxChars`: how much of the
  assistant's last reply goes to the model. `saidShownChars`: how much of the person's message the panel shows.
- `offersKept`: offers kept in storage, newest first. `offersShown`: shown before "Show N more".
- `savedShownMs`: how long "Saved to …" stays. `modelTimeoutMs`: the model call is stopped after this.
- `heading`: rules are added under this heading (created at the end of the file when missing).
- `sharedFile`: the "All agents" file.
- `claudeModPlugin`: the key, in `~/.claude/settings.json` "enabledPlugins", of a Claude Code mod that makes the same offers. While that mod is on,
  prompts typed into Claude are skipped here, so one message never gets two offers.
- `noProjectFolders`: a chat whose folder is one of these (or inside one) gets no "This project" button.
- `models`: the model choices. Must match `enum` of the `model` setting in `orca-plugin.json`.
- `claudePaths`: where to look for the `claude` program before trying `PATH`.

`~` means the home folder.

## draft-prompt.md, system-prompt.md

The text sent to the model. `draft-prompt.md` has three placeholders, all required: `{{reply}}`, `{{correction}}` and
`{{fence}}` (a random marker per call; use it in the tags around the reply and the message, such as
`<reply-{{fence}}>`). Text in the reply or message that looks like a `<reply…>` or `<correction…>` tag is removed. The answer must stay JSON: `{"correction": true|false, "rule": "..." | "NONE"}`.
