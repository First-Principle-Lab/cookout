#!/usr/bin/env bash
# Install cookout as a local application from this checkout: build the board and its MCP server, install both
# globally with npm, (re)start the board and runner services, and copy the skills into the harness skill folders
# that exist on this machine. Run it from anywhere: `scripts/install-local.sh`.
#
# What it leaves on the machine:
#   - `cookout` on PATH, from the packed build of this checkout, running as the cookout-board user service
#   - `cookout-mcp` on PATH, from the packed build of packages/cookout-mcp (register its path in T3 Code)
#   - `skills/cookout` and `skills/cookout-hub` in ~/.claude/skills, ~/.codex/skills, ~/.config/opencode/skills
#     and ~/.gemini/config/skills, where those folders (or the CLI's parent) exist
#
# Environment: COOKOUT_PORT (default 3000), COOKOUT_PUBLIC_URL (default http://localhost:$COOKOUT_PORT).
# The board's database, attachments and secrets key in ~/.local/state/cookout/board are kept as they are.
set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
port="${COOKOUT_PORT:-3000}"
public_url="${COOKOUT_PUBLIC_URL:-http://localhost:${port}}"
pack_dir="$(mktemp -d)"
trap 'rm -rf "$pack_dir"' EXIT

step() { printf '\n==> %s\n' "$*"; }

step "Building the board from $repo"
cd "$repo"
pnpm install --frozen-lockfile
pnpm build

step "Installing the cookout command globally from the packed build"
npm pack --pack-destination "$pack_dir" >/dev/null
# The tarball is named after the package: ai-hero-cookout-<version>.tgz
board_tarball="$(ls "$pack_dir"/ai-hero-cookout-*.tgz | head -1)"
npm i -g "$board_tarball" --no-fund --no-audit
cookout --version

step "Building and installing the cookout MCP server globally"
cd "$repo/packages/cookout-mcp"
npm install --no-fund --no-audit
npm run build
npm pack --pack-destination "$pack_dir" >/dev/null
mcp_tarball="$(ls "$pack_dir"/first-principle-lab-cookout-mcp-*.tgz | head -1)"
npm i -g "$mcp_tarball" --no-fund --no-audit
mcp_bin="$(command -v cookout-mcp)"
mcp_root="$(npm root -g)"
mcp_entry="$mcp_root/@first-principle-lab/cookout-mcp/dist/index.js"
test -x "$mcp_bin" && test -f "$mcp_entry"
printf 'cookout-mcp: %s\n' "$mcp_bin"

step "Building and installing the cookout hub runner globally"
cd "$repo/packages/hub-runner"
npm install --no-fund --no-audit
npm run build
npm pack --pack-destination "$pack_dir" >/dev/null
hub_runner_tarball="$(ls "$pack_dir"/first-principle-lab-cookout-hub-runner-*.tgz | head -1)"
npm i -g "$hub_runner_tarball" --no-fund --no-audit
hub_runner_bin="$(command -v cookout-hub-runner)"
hub_runner_entry="$mcp_root/@first-principle-lab/cookout-hub-runner/dist/index.js"
test -x "$hub_runner_bin" && test -f "$hub_runner_entry"
printf 'cookout-hub-runner: %s\n' "$hub_runner_bin"

step "Installing the skills for the harnesses found on this machine"
for dir in "$HOME/.claude/skills" "$HOME/.codex/skills" "$HOME/.config/opencode/skills" "$HOME/.gemini/config/skills"; do
  parent="$(dirname "$dir")"
  if [[ -d "$dir" || -d "$parent" ]]; then
    mkdir -p "$dir"
    rm -rf "$dir/cookout" "$dir/cookout-hub"
    cp -r "$repo/skills/cookout" "$dir/cookout"
    cp -r "$repo/skills/cookout-hub" "$dir/cookout-hub"
    printf 'installed into %s: cookout, cookout-hub\n' "$dir"
  fi
done

step "Starting the board service"
if command -v systemctl >/dev/null 2>&1 && systemctl --user list-unit-files cookout-board.service 2>/dev/null | grep -q '^cookout-board\.service'; then
  systemctl --user restart cookout-board.service
else
  cookout board install --port "$port" --public-url "$public_url"
fi

for i in $(seq 1 30); do
  if curl -fsS --max-time 2 "http://localhost:${port}/v1/health" >/dev/null 2>&1; then
    break
  fi
  sleep 0.5
done
health="$(curl -fsS --max-time 3 "http://localhost:${port}/v1/health")"
printf 'health: %s\n' "$health"

if command -v systemctl >/dev/null 2>&1 && systemctl --user list-unit-files cookout-runner.service 2>/dev/null | grep -q '^cookout-runner\.service'; then
  step "Restarting the runner service"
  systemctl --user restart cookout-runner.service
fi

# The hub runner (packages/hub-runner) wakes hub provider agents on a mention through T3 Code threads. It only runs
# when a config exists at ~/.config/cookout/hub-runner.json; the guide has an example.
if [[ -f "$HOME/.config/cookout/hub-runner.json" ]] && command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then
  step "Installing the hub runner service"
  node_bin="$(command -v node)"
  unit="$HOME/.config/systemd/user/cookout-hub-runner.service"
  mkdir -p "$(dirname "$unit")" "$HOME/.local/state/cookout"
  cat >"$unit" <<UNIT
[Unit]
Description=cookout hub runner: wake the hub's provider agents on a mention through T3 Code threads

[Service]
ExecStart="$node_bin" "$hub_runner_entry" start
Environment="PATH=$PATH"
StandardOutput=append:$HOME/.local/state/cookout/hub-runner.log
StandardError=append:$HOME/.local/state/cookout/hub-runner.log
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
UNIT
  systemctl --user daemon-reload
  systemctl --user enable --now cookout-hub-runner.service
  systemctl --user restart cookout-hub-runner.service
  printf 'hub runner: %s (logs in ~/.local/state/cookout/hub-runner.log)\n' "$unit"
else
  printf '\nHub runner: not installed (no ~/.config/cookout/hub-runner.json yet; see docs/guides/install-local.md).\n'
fi

cat <<EOF

==> Installed.

Board:      $public_url  (service: cookout-board)
MCP server: node $mcp_entry
            (registered in T3 Code as the environment MCP server "cookout": command "node", the path above as its
            only argument, env COOKOUT_URL=$public_url, eager true — via t3_mcp_server_update in a T3 thread)
Hub runner: cookout-hub-runner  (wakes the hub's provider agents on a mention through T3 Code threads)

Copy the same MCP entry into a Pi MCP config (~/.pi/agent/mcp.json) if T3 runs Pi threads on this machine;
see docs/guides/hub-with-t3.md.
EOF
