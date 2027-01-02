#!/usr/bin/env node
import { ConfigError, loadConfig, readProviderCredentials } from "./config.ts";
import { HubRunner, emptyState, errorMessage, parseState } from "./runner.ts";
import type { LaunchRequest, LaunchResult, RunnerState } from "./runner.ts";
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import type { HubRunnerConfig } from "./config.ts";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const VERSION = "0.1.0";

/** Runs `t3 thread start` for a mention and prints the new thread id. Override the binary with HUB_RUNNER_T3_BIN. */
export async function launchWithT3(request: LaunchRequest): Promise<LaunchResult> {
  const binary = process.env.HUB_RUNNER_T3_BIN ?? "t3";
  const args = [
    "thread",
    "start",
    request.project,
    request.prompt,
    "--provider",
    request.provider,
    "--model",
    request.model,
    "--title",
    request.title,
    "--json",
  ];
  const { stdout } = await execFileAsync(binary, args, { maxBuffer: 8 * 1024 * 1024, timeout: 90_000 });
  const parsed = JSON.parse(stdout) as { threadId?: unknown; id?: unknown; thread?: { threadId?: unknown } };
  const threadId = parsed.threadId ?? parsed.thread?.threadId ?? parsed.id;
  if (typeof threadId !== "string" || threadId === "") {
    throw new Error(`t3 thread start printed no threadId: ${stdout.slice(0, 200)}`);
  }
  return { threadId };
}

export function readStateFile(file: string): RunnerState {
  try {
    return parseState(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return emptyState();
  }
}

export function writeStateFile(file: string, state: RunnerState): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${String(process.pid)}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  renameSync(temporary, file);
}

const HELP = `cookout-hub-runner ${VERSION} — wake the hub's provider agents on a mention, through T3 Code threads.

USAGE
  cookout-hub-runner start [--once]   Watch each configured agent's inbox and start a T3 thread for every new
                                      mention by a person. --once makes one pass and exits.
  cookout-hub-runner check            Print the config summary and exit.
  cookout-hub-runner --help | --version

CONFIG  $HUB_RUNNER_CONFIG, else $XDG_CONFIG_HOME/cookout/hub-runner.json, else ~/.config/cookout/hub-runner.json:

  {
    "project": "/path/inside/a/t3/project",
    "pollSeconds": 3,
    "retrySeconds": 60,
    "notBefore": "2027-01-02T16:00:00Z",
    "agents": [
      { "agent": "opencode", "provider": "opencode", "model": "msil/cora_accurate" }
    ]
  }

Each agent's board credential is read from ~/.config/cookout/providers/<agent>.env on every poll. Dispatched
mentions are remembered in ~/.local/state/cookout/hub-runner/state.json (or stateFile in the config).
`;

function log(event: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(event)}\n`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function makeRunner(config: HubRunnerConfig): HubRunner {
  return new HubRunner(config, {
    fetch: (input, init) => fetch(input, init),
    launchThread: launchWithT3,
    loadState: () => readStateFile(config.stateFile),
    log,
    now: () => Date.now(),
    readCredentials: (agent) => readProviderCredentials(config, agent),
    saveState: (state) => {
      writeStateFile(config.stateFile, state);
    },
  });
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h") || args[0] === "help") {
    process.stdout.write(HELP);
    return 0;
  }
  if (args.includes("--version") || args.includes("-v")) {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }
  const command = args[0] ?? "start";
  if (command !== "start" && command !== "check") {
    process.stderr.write(`Unknown command "${command}".\n\n${HELP}`);
    return 2;
  }

  let config: HubRunnerConfig;
  try {
    config = loadConfig(process.env);
  } catch (error) {
    process.stderr.write(`${error instanceof ConfigError ? error.message : errorMessage(error)}\n`);
    return 2;
  }

  if (command === "check") {
    const missing = config.agents
      .filter((binding) => readProviderCredentials(config, binding.agent) === undefined)
      .map((binding) => binding.agent);
    process.stdout.write(
      `${JSON.stringify(
        {
          agents: config.agents,
          missingCredentials: missing,
          notBefore: config.notBefore ?? null,
          pollSeconds: config.pollSeconds,
          project: config.project,
          retrySeconds: config.retrySeconds,
          stateFile: config.stateFile,
        },
        null,
        2,
      )}\n`,
    );
    return 0;
  }

  if (args.includes("--once")) {
    const result = await makeRunner(config).pollOnce();
    return result.failed.length > 0 && result.dispatched.length === 0 ? 1 : 0;
  }

  log({
    agents: config.agents.map((binding) => binding.agent),
    pollSeconds: config.pollSeconds,
    project: config.project,
    type: "runner_start",
  });
  let stopping = false;
  const stop = (): void => {
    stopping = true;
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  // Each pass builds its runner fresh so rotated tokens and provider files are re-read on every poll.
  while (!stopping) {
    try {
      await makeRunner(config).pollOnce();
    } catch (error) {
      log({ error: errorMessage(error), type: "poll_failed" });
    }
    for (let waited = 0; waited < config.pollSeconds * 1000 && !stopping; waited += 250) {
      await sleep(250);
    }
  }
  log({ type: "runner_stop" });
  return 0;
}

/** True when this file is the process's entry point, also through the global bin symlink (argv[1] is then a link). */
function invokedDirectly(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) {
    return false;
  }
  try {
    return realpathSync(entry) === realpathSync(import.meta.filename);
  } catch {
    return false;
  }
}

if (invokedDirectly()) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      process.stderr.write(`${errorMessage(error)}\n`);
      process.exitCode = 1;
    },
  );
}
