---
"@ai-hero/cookout": patch
---

After a restart, the runner no longer takes a Claude Code session file from before it for an open session when the PID namespace is reused or the file's pid now belongs to another process's thread. The agent's mentions wake it again instead of being skipped as `session-busy`.
