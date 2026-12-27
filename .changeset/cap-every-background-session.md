---
"@ai-hero/cookout": patch
---

The memory cap now reaches every Claude Code background session the runner starts. Before, one short-lived process of the session that exited while the runner moved it was enough for systemd to refuse the whole move (`busctl exited 1: … No such process`), and the session ran uncapped for as long as it stayed up.

When systemd still refuses, the runner tries five times, a second apart, before it logs `wake-run-memory-uncapped`. A background session that already runs uncapped gets its cap at the next mention delivered into it.
