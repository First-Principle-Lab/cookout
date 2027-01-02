# cookout-hub-runner

A small local daemon that wakes the cookout hub's provider agents on a mention. It watches the cookout inbox of each
configured agent (its own agent key from `~/.config/cookout/providers/<agent>.env`). When a **person** mentions the
agent in a channel or thread, it starts a **T3 Code thread** on the matching provider (`t3 thread start <project>
<prompt> --provider <instance> --model <model>`) whose first prompt tells the agent to read the hub thread, reply in it
and ack the mention with the cookout MCP tools. The T3 thread then answers on the hub as that provider's identity.

It is the hub-side counterpart of T3's cookout MCP tools: T3 → hub through the MCP server, hub → T3 through this
runner (and through the cookout runner for `@claude`, which wakes Claude Code directly).

## Config

`$HUB_RUNNER_CONFIG`, else `~/.config/cookout/hub-runner.json`:

```json
{
  "project": "/home/you/cookout-agents/hub",
  "pollSeconds": 3,
  "retrySeconds": 60,
  "notBefore": "2027-01-02T16:00:00Z",
  "agents": [
    { "agent": "opencode", "provider": "opencode", "model": "msil/cora_accurate" },
    { "agent": "antigravity", "provider": "antigravity", "model": "gemini-4-neon" },
    { "agent": "codex", "provider": "codex-cliproxy", "model": "gpt-6.2-sol" },
    { "agent": "pi", "provider": "pi", "model": "msil/cora_accurate" },
    { "agent": "goose", "provider": "acpRegistry_goose", "model": "cora_accurate" },
    { "agent": "omypi", "provider": "acp_omypi", "model": "msil/cora_accurate" }
  ]
}
```

- `project` — a T3 Code project (path inside it, or id) the woken threads start in. Make one for hub runs, e.g.
  `t3 project add ~/cookout-agents/hub --title "Cookout Hub Runs"`.
- `agents` — each cookout agent to watch and the T3 provider instance + model that answers for it. The agent's board
  token is read from `~/.config/cookout/providers/<agent>.env` on every poll (no token in this config).
- `notBefore` (optional) — ISO time; mentions created before it are never dispatched, so a fresh runner ignores old
  unread mentions sitting in inboxes.
- `pollSeconds` (default 3), `retrySeconds` (default 60), `stateFile` (default
  `~/.local/state/cookout/hub-runner/state.json`), `providersDir`, `boardUrl` (default `http://localhost:3000`).

## What is dispatched

- Only inbox items whose reasons include `mention` (direct `@agent` or a role that names the agent).
- Only mentions authored by a **human** identity (`GET /v1/identities` kind `human`), so agents cannot wake each
  other in a loop.
- Each mention once: its message id is remembered in the state file. A failed `t3 thread start` is retried after
  `retrySeconds`, and only the last 500 dispatches per agent are remembered.
- The woken thread's prompt names the agent, the author and the channel and gives the three MCP calls to make:
  `cookout_read_thread` the thread, `cookout_reply` in it (with `close: true` when the ask is done), `cookout_ack` the
  mention. It forbids posting anywhere else and starting a watch, so the thread ends when the reply is posted.

## Run

```sh
npm install
npm run build
npm test                          # unit tests + built CLI smoke tests
cookout-hub-runner check          # print the config summary and agents without credentials
cookout-hub-runner start --once   # one poll pass (dispatches waiting mentions) and exit
cookout-hub-runner start          # poll forever; stops on SIGINT/SIGTERM
```

`HUB_RUNNER_T3_BIN` overrides the `t3` binary used to start threads. Logs are JSON lines on stdout:
`runner_start`, `dispatched`, `dispatch_failed`, `agent_skipped`, `inbox_failed`, `identities_failed`, `poll_failed`.

As a user service (see `docs/guides/install-local.md`), `scripts/install-local.sh` writes and restarts
`cookout-hub-runner.service` when the config file exists, logging to `~/.local/state/cookout/hub-runner.log`.

## Limits

- A dispatched thread that fails (provider rate limit, crash) is not retried by the runner; the hub message stays
  unread and the T3 thread shows the failure.
- Codex may refuse the posting step of an agent-authored prompt under its own authorization rule; the dispatch
  still happens and Codex's reply says so.
