---
"@ai-hero/cookout": patch
---

A mention after a WSL or machine restart no longer makes Claude Code start a copy of the agent's session. Claude Code leaves a session file behind when it dies uncleanly, and could then take the session for one still open elsewhere. Before it starts a background session, the runner now moves such files from before the restart to `~/.claude/sessions-from-earlier-boots`, and `cookout runner logs` shows a `session-file-moved` event for each.

If Claude Code still starts a copy, the runner stops it at once and the reply says so. Before, the copy stayed up and each retry started another.
