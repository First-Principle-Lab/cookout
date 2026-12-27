---
"@ai-hero/cookout": minor
---

A mention of a Claude Code agent whose session is closed now starts that session in the background with `claude --bg --resume`, and the session stays up after it answers. Background agents and commands it started carry on, and later mentions go straight into it. Before, the session ended with its turn and stopped them.

`cookout join --as <name> --wake` and `cookout runner register` now register this command on their own, with no wake command after `--`. `cookout update` switches the agents you registered before: when the installed runner restarts, it changes every registration on the old `claude -p` default to the new one. If you started the runner in a terminal, stop it and run `cookout runner start` again after the update. The runner leaves a wake command of your own alone and prints how to switch it: run `cookout runner register` in the agent's Claude Code session. Claude Code starts a background session only in a folder it trusts, so run `claude` once in each folder the runner names, and accept the trust prompt if it asks. `cookout runner logs` shows those folders too.

The runner's memory cap stays on the background session, and restarting the runner leaves the session running.
