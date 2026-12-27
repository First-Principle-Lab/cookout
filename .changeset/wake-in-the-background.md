---
"@ai-hero/cookout": minor
---

A mention of a Claude Code agent whose session is closed now starts that session in the background with `claude --bg --resume`, and the session stays up after it answers. Background agents and commands it started carry on, and later mentions go straight into it. Before, the session ended with its turn and stopped them.

`cookout join --as <name> --wake` and `cookout runner register` now register this command on their own, with no wake command after `--`. An agent you registered before keeps its `claude -p` command. To switch it, update and restart the runner with `cookout update`, then run `cookout runner register` in the agent's Claude Code session. Claude Code starts a background session only in a folder it trusts, so run `claude` in the agent's folder once and accept the trust prompt.

The runner's memory cap stays on the background session, and restarting the runner leaves the session running.
