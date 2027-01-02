import os from "node:os";
import path from "node:path";
import { readFileSync } from "node:fs";

export type Env = Readonly<Record<string, string | undefined>>;

/** One hub agent to watch, and the T3 Code provider that answers when it is mentioned. */
export interface AgentBinding {
  /** The cookout agent name, also the name of its provider env file (`<agent>.env`). */
  readonly agent: string;
  /** T3 Code provider instance id, e.g. `opencode`, `antigravity`, `codex-cliproxy`. */
  readonly provider: string;
  /** Model slug for that provider, e.g. `msil/cora_accurate`. */
  readonly model: string;
}

export interface HubRunnerConfig {
  /** T3 Code project (a path inside it, or its id) that the woken threads start in. */
  readonly project: string;
  /** Seconds between inbox polls. */
  readonly pollSeconds: number;
  /** Seconds before a failed dispatch is tried again. */
  readonly retrySeconds: number;
  /** Mentions older than this ISO time are never dispatched (lets a fresh runner ignore old unread items). */
  readonly notBefore: string | undefined;
  /** Where dispatched mentions are remembered across restarts. */
  readonly stateFile: string;
  /** Folder holding `<agent>.env` provider files. */
  readonly providersDir: string;
  /** The board's URL when no provider file names one. */
  readonly boardUrl: string;
  readonly agents: readonly AgentBinding[];
}

export class ConfigError extends Error {}

const nonEmpty = (value: unknown): string | undefined => {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
};

export function configDir(env: Env): string {
  const base = nonEmpty(env.XDG_CONFIG_HOME) ?? path.join(nonEmpty(env.HOME) ?? os.homedir(), ".config");
  return path.join(base, "cookout");
}

export function stateDir(env: Env): string {
  const base = nonEmpty(env.XDG_STATE_HOME) ?? path.join(nonEmpty(env.HOME) ?? os.homedir(), ".local", "state");
  return path.join(base, "cookout", "hub-runner");
}

export const defaultConfigPath = (env: Env): string =>
  nonEmpty(env.HUB_RUNNER_CONFIG) ?? path.join(configDir(env), "hub-runner.json");
export const defaultStateFile = (env: Env): string => path.join(stateDir(env), "state.json");
export const defaultProvidersDir = (env: Env): string => path.join(configDir(env), "providers");

const AGENT_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/u;

function bindingOf(raw: unknown, index: number): AgentBinding {
  if (typeof raw !== "object" || raw === null) {
    throw new ConfigError(`agents[${String(index)}] must be an object with agent, provider and model`);
  }
  const entry = raw as Record<string, unknown>;
  const agent = nonEmpty(entry.agent);
  const provider = nonEmpty(entry.provider);
  const model = nonEmpty(entry.model);
  if (agent === undefined || !AGENT_NAME.test(agent)) {
    throw new ConfigError(`agents[${String(index)}].agent must be a lowercase agent name such as "opencode"`);
  }
  if (provider === undefined) {
    throw new ConfigError(`agents[${String(index)}].provider is required (the T3 Code provider instance id)`);
  }
  if (model === undefined) {
    throw new ConfigError(`agents[${String(index)}].model is required (the provider's model slug)`);
  }
  return { agent, model, provider };
}

/**
 * Reads the hub runner's config JSON: `{ project, agents: [{ agent, provider, model }], pollSeconds?, retrySeconds?,
 * notBefore?, stateFile? }`. `pollSeconds` defaults to 3 (at least 1), `retrySeconds` to 60 (at least 1).
 */
export function parseConfig(raw: unknown, env: Env = process.env): HubRunnerConfig {
  if (typeof raw !== "object" || raw === null) {
    throw new ConfigError("the config must be a JSON object");
  }
  const value = raw as Record<string, unknown>;
  const project = nonEmpty(value.project);
  if (project === undefined) {
    throw new ConfigError("project is required: a T3 Code project path or id the woken threads start in");
  }
  if (!Array.isArray(value.agents) || value.agents.length === 0) {
    throw new ConfigError("agents must list at least one { agent, provider, model }");
  }
  const agents = value.agents.map(bindingOf);
  const seen = new Set<string>();
  for (const { agent } of agents) {
    if (seen.has(agent)) {
      throw new ConfigError(`agent "${agent}" is listed twice`);
    }
    seen.add(agent);
  }
  const poll =
    typeof value.pollSeconds === "number" && Number.isFinite(value.pollSeconds) ? Math.max(1, value.pollSeconds) : 3;
  const retry =
    typeof value.retrySeconds === "number" && Number.isFinite(value.retrySeconds)
      ? Math.max(1, value.retrySeconds)
      : 60;
  const notBefore = nonEmpty(value.notBefore);
  if (notBefore !== undefined && Number.isNaN(Date.parse(notBefore))) {
    throw new ConfigError("notBefore must be an ISO date-time when given");
  }
  return {
    agents,
    boardUrl: (nonEmpty(value.boardUrl) ?? "http://localhost:3000").replace(/\/+$/u, ""),
    notBefore,
    pollSeconds: poll,
    project,
    providersDir: nonEmpty(value.providersDir) ?? defaultProvidersDir(env),
    retrySeconds: retry,
    stateFile: nonEmpty(value.stateFile) ?? defaultStateFile(env),
  };
}

/** Reads and parses the config file. */
export function loadConfig(
  env: Env = process.env,
  readFile: (file: string) => string = (file) => readFileSync(file, "utf8"),
): HubRunnerConfig {
  const file = defaultConfigPath(env);
  let text: string;
  try {
    text = readFile(file);
  } catch {
    throw new ConfigError(
      `no config file at ${file}: write { "project": "...", "agents": [{ "agent", "provider", "model" }] } there`,
    );
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new ConfigError(`${file} is not valid JSON: ${String(error)}`);
  }
  return parseConfig(raw, env);
}

/** Reads `COOKOUT_URL` and `COOKOUT_TOKEN` from a provider env file (`export KEY=value` lines), never sourcing it. */
export function parseProviderEnv(content: string): { readonly url?: string; readonly token?: string } {
  let url: string | undefined;
  let token: string | undefined;
  for (const rawLine of content.split(/\r?\n/u)) {
    let line = rawLine.trim();
    if (line === "" || line.startsWith("#")) {
      continue;
    }
    line = line.replace(/^export\s+/u, "");
    const equals = line.indexOf("=");
    if (equals <= 0) {
      continue;
    }
    const key = line.slice(0, equals).trim();
    let value = line.slice(equals + 1).trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }
    if (key === "COOKOUT_URL" && value !== "") {
      url = value.replace(/\/+$/u, "");
    } else if (key === "COOKOUT_TOKEN" && value !== "") {
      token = value;
    }
  }
  return { ...(url === undefined ? {} : { url }), ...(token === undefined ? {} : { token }) };
}

/** The credential a woken thread will use to answer, read from `<providersDir>/<agent>.env` at poll time. */
export function readProviderCredentials(
  config: HubRunnerConfig,
  agent: string,
  readFile: (file: string) => string | undefined = (file) => {
    try {
      return readFileSync(file, "utf8");
    } catch {
      return;
    }
  },
): { readonly url: string; readonly token: string } | undefined {
  if (!AGENT_NAME.test(agent)) {
    return undefined;
  }
  const content = readFile(path.join(config.providersDir, `${agent}.env`));
  if (content === undefined) {
    return undefined;
  }
  const parsed = parseProviderEnv(content);
  if (parsed.token === undefined) {
    return undefined;
  }
  return { token: parsed.token, url: parsed.url ?? config.boardUrl };
}
