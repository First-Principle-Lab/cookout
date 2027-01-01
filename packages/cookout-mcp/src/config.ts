import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Credential resolution for the cookout MCP server, in order:
 *
 * 1. COOKOUT_TOKEN, then COOKOUT_SESSION, from the server's environment.
 * 2. COOKOUT_IDENTITY: read ~/.config/cookout/providers/<identity>.env and take COOKOUT_TOKEN (and COOKOUT_URL when
 *    COOKOUT_URL is not set in the environment). When set, COOKOUT_IDENTITY is authoritative: no harness guessing.
 * 3. Detect the harness that spawned this process, map it to a provider identity, and read that identity's provider
 *    file: environment markers first, then the parent process chain from /proc (Linux) up to six ancestors, then the
 *    fallback identity t3 when ~/.config/cookout/providers/t3.env exists.
 *
 * Provider files are parsed as `export KEY=value` lines, never sourced by a shell. No function here ever returns or
 * logs a token except as the `token` field meant to be sent to the board.
 */

/** Default board URL when COOKOUT_URL is unset or empty. */
export const DEFAULT_COOKOUT_URL = "http://localhost:3000";

export type Env = Readonly<Record<string, string | undefined>>;

/** Where a resolved token came from: the environment, a provider env file, or nowhere. */
export type TokenSource = "env" | "provider-env" | "none";

export interface CookoutConfig {
  /** The board's base URL, with no trailing slash. */
  readonly url: string;
  /** The bearer token to act with, or undefined when none resolved. Never log or return this. */
  readonly token: string | undefined;
  /** The provider identity whose env file supplied the token, when tokenSource is provider-env. */
  readonly identity?: string;
  /** Where the token came from. */
  readonly tokenSource: TokenSource;
}

/** The two settings read from a provider env file, normalized. */
export interface ProviderEnv {
  /** COOKOUT_URL with trailing slashes stripped, when set. */
  readonly url?: string;
  /** COOKOUT_TOKEN, when set and not blank. */
  readonly token?: string;
}

/** Injectable pieces of credential resolution, used by tests. */
export interface ConfigDeps {
  /** The providers directory, or null to disable provider files. Default: ~/.config/cookout/providers. */
  readonly providersDir?: string | null | undefined;
  /** Reads one provider file's text, or undefined when it is missing or unreadable. Default: reads from disk. */
  readonly readFile?: ((file: string) => string | undefined) | undefined;
  /** Detects the harness provider from process ancestry, or undefined when none matches. Default: walks /proc. */
  readonly detectFromProcess?: (() => string | undefined) | undefined;
}

/** Trimmed value, or undefined when unset or blank. */
export function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed === "" ? undefined : trimmed;
}

/** Trims a board URL and strips trailing slashes. */
export function normalizeUrl(value: string | undefined): string | undefined {
  const trimmed = nonEmpty(value);
  return trimmed === undefined ? undefined : trimmed.replace(/\/+$/u, "");
}

/** The default providers directory: ~/.config/cookout/providers. */
export function defaultProvidersDir(homeDir: string | undefined = os.homedir()): string {
  return path.join(homeDir, ".config", "cookout", "providers");
}

function defaultReadFile(file: string): string | undefined {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
}

const IDENTITY_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/u;

/** A provider name is a plain file name under the providers directory: no slashes, no leading dot. */
export function normalizeIdentity(value: string | undefined): string | undefined {
  const trimmed = nonEmpty(value)?.toLowerCase();
  return trimmed !== undefined && IDENTITY_PATTERN.test(trimmed) ? trimmed : undefined;
}

/**
 * Parses a provider env file of `export KEY=value` lines (also plain `KEY=value`), without running a shell. Blank
 * lines and `#` comments are skipped; matching single or double quotes around a value are stripped, and an unquoted
 * value loses a trailing ` # comment`. Values such as `$(...)` stay literal text. Only COOKOUT_URL (normalized) and
 * COOKOUT_TOKEN are returned.
 */
export function parseProviderEnv(content: string): ProviderEnv {
  const values: Record<string, string> = {};
  for (const rawLine of content.replace(/^\uFEFF/u, "").split(/\r?\n/u)) {
    let line = rawLine.trim();
    if (line === "" || line.startsWith("#")) {
      continue;
    }
    if (/^export\s+/u.test(line)) {
      line = line.replace(/^export\s+/u, "").trim();
    }
    const equals = line.indexOf("=");
    if (equals <= 0) {
      continue;
    }
    const key = line.slice(0, equals).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(key)) {
      continue;
    }
    const rawValue = line.slice(equals + 1).trim();
    const quoted = /^(['"])(.*?)\1/u.exec(rawValue);
    values[key] = quoted === null ? rawValue.replace(/\s+#.*$/u, "").trim() : (quoted[2] ?? "");
  }
  const url = normalizeUrl(values.COOKOUT_URL);
  const token = nonEmpty(values.COOKOUT_TOKEN);
  return {
    ...(url === undefined ? {} : { url }),
    ...(token === undefined ? {} : { token }),
  };
}

/**
 * Maps an AI_AGENT value, as some harnesses set it (such as opencode or claude-code), to a provider identity.
 */
export function identityForAiAgent(value: string | undefined): string | undefined {
  const agent = nonEmpty(value)?.toLowerCase();
  if (agent === undefined) {
    return undefined;
  }
  if (agent.includes("claude")) {
    return "claude";
  }
  if (agent.includes("opencode")) {
    return "opencode";
  }
  if (agent.includes("codex")) {
    return "codex";
  }
  if (agent.includes("gemini") || agent.includes("antigravity") || agent === "agy" || agent.startsWith("agy-")) {
    return "antigravity";
  }
  if (agent === "goose" || agent.startsWith("goose-")) {
    return "goose";
  }
  if (agent === "pi" || agent.startsWith("pi-")) {
    return "pi";
  }
  if (agent === "omp" || agent === "omypi" || agent.includes("oh-my-pi")) {
    return "omypi";
  }
  return undefined;
}

const CODEX_MARKERS = ["CODEX_THREAD_ID", "CODEX_CI", "CODEX_HOME"] as const;

/**
 * Reads the harness from environment markers, in this order: CLAUDECODE=1 (claude), OPENCODE=1 (opencode),
 * CODEX_THREAD_ID / CODEX_CI / CODEX_HOME (codex), GEMINI_CLI / ANTIGRAVITY* / AGY* (antigravity), then AI_AGENT when
 * it names a known harness.
 */
export function identityFromEnvMarkers(env: Env): string | undefined {
  if (env.CLAUDECODE?.trim() === "1") {
    return "claude";
  }
  if (env.OPENCODE?.trim() === "1") {
    return "opencode";
  }
  for (const marker of CODEX_MARKERS) {
    if (nonEmpty(env[marker]) !== undefined) {
      return "codex";
    }
  }
  if (nonEmpty(env.GEMINI_CLI) !== undefined) {
    return "antigravity";
  }
  const antigravityMarker = Object.keys(env)
    .filter((key) => /^(?:ANTIGRAVITY|AGY)/u.test(key) && nonEmpty(env[key]) !== undefined)
    .toSorted()[0];
  if (antigravityMarker !== undefined) {
    return "antigravity";
  }
  return identityForAiAgent(env.AI_AGENT);
}

interface ProcessIdentityRule {
  readonly identity: string;
  readonly prefixes: readonly string[];
}

const PROCESS_IDENTITY_RULES: readonly ProcessIdentityRule[] = [
  { identity: "claude", prefixes: ["claude"] },
  { identity: "opencode", prefixes: ["opencode"] },
  { identity: "codex", prefixes: ["codex"] },
  { identity: "antigravity", prefixes: ["agy", "antigravity"] },
  { identity: "pi", prefixes: ["pi"] },
  { identity: "goose", prefixes: ["goose"] },
  { identity: "omypi", prefixes: ["omp", "omypi", "oh-my-pi"] },
];

const GENERIC_RUNTIMES = new Set(["node", "bun", "deno", "sh", "bash", "zsh", "dash", "fish"]);
const EXECUTABLE_SUFFIXES = [".exe", ".js", ".mjs", ".cjs"] as const;

function processName(raw: string): string {
  let name = path.basename(raw.trim()).toLowerCase();
  for (const suffix of EXECUTABLE_SUFFIXES) {
    if (name.endsWith(suffix)) {
      name = name.slice(0, -suffix.length);
      break;
    }
  }
  return name;
}

function matchesPrefix(candidate: string, prefix: string): boolean {
  return candidate === prefix || candidate.startsWith(`${prefix}-`) || candidate.startsWith(`${prefix}_`);
}

/**
 * Maps one process's /proc comm and cmdline to a provider identity. comm, the executable (argv[0]) and a script path
 * (argv[1]) are considered, so `bun /path/to/opencode` and a binary named `opencode` both match. The cmdline may use
 * NUL separators (as /proc does) or spaces (as in tests).
 */
export function identityOfProcess(comm: string | undefined, cmdline: string | undefined): string | undefined {
  const candidates: string[] = [];
  if (comm !== undefined && comm.trim() !== "") {
    candidates.push(comm);
  }
  if (cmdline !== undefined) {
    const argv = cmdline.split(cmdline.includes("\0") ? "\0" : /\s+/u).filter((argument) => argument !== "");
    candidates.push(...argv.slice(0, 2));
  }
  for (const candidate of candidates) {
    const name = processName(candidate);
    if (name === "" || GENERIC_RUNTIMES.has(name)) {
      continue;
    }
    for (const rule of PROCESS_IDENTITY_RULES) {
      if (rule.prefixes.some((prefix) => matchesPrefix(name, prefix))) {
        return rule.identity;
      }
    }
  }
  return undefined;
}

export interface ProcessDetectionOptions {
  /** Usually /proc. Injected with a fake tree in tests. */
  readonly procRoot?: string | undefined;
  /** The pid to start walking from. Default: this process. */
  readonly selfPid?: number | undefined;
  /** How many parent links to follow. Default: 6. */
  readonly maxAncestors?: number | undefined;
}

const DEFAULT_MAX_ANCESTORS = 6;

function readProcText(procRoot: string, pid: number, name: string): string | undefined {
  try {
    return readFileSync(path.join(procRoot, String(pid), name), "utf8");
  } catch {
    return undefined;
  }
}

function parentPidOf(procRoot: string, pid: number): number | undefined {
  const status = readProcText(procRoot, pid, "status");
  if (status === undefined) {
    return undefined;
  }
  const match = /^PPid:\s+(\d+)\s*$/mu.exec(status);
  if (match === null) {
    return undefined;
  }
  const parent = Number(match[1]);
  return Number.isSafeInteger(parent) ? parent : undefined;
}

/**
 * Walks this process's parent chain (up to six parents by default) through /proc/<pid>/comm, cmdline and status, and
 * maps the first matching ancestor to a provider identity. Reads nothing on systems without /proc, and never throws.
 */
export function detectIdentityFromProcess(options: ProcessDetectionOptions = {}): string | undefined {
  const procRoot = options.procRoot ?? "/proc";
  const maxAncestors = options.maxAncestors ?? DEFAULT_MAX_ANCESTORS;
  let pid = options.selfPid ?? process.pid;
  const visited = new Set<number>();
  for (let level = 0; level <= maxAncestors; level += 1) {
    if (!Number.isSafeInteger(pid) || pid <= 0 || visited.has(pid)) {
      break;
    }
    visited.add(pid);
    const comm = readProcText(procRoot, pid, "comm");
    const cmdline = readProcText(procRoot, pid, "cmdline");
    const identity = identityOfProcess(comm, cmdline);
    if (identity !== undefined) {
      return identity;
    }
    const parent = parentPidOf(procRoot, pid);
    if (parent === undefined || parent === pid || parent === 0) {
      break;
    }
    pid = parent;
  }
  return undefined;
}

/**
 * Resolves the board URL and bearer token: COOKOUT_TOKEN / COOKOUT_SESSION from the environment, then the provider
 * file named by COOKOUT_IDENTITY, then the provider file for the harness detected from environment markers or the
 * parent process chain, then the t3 provider file as a last resort. Never throws for a missing or unreadable file:
 * the answer then has token undefined and tokenSource "none", and the server starts anyway.
 */
export function readConfig(env: Env, deps: ConfigDeps = {}): CookoutConfig {
  const envUrl = normalizeUrl(env.COOKOUT_URL);
  const urlWith = (providerUrl: string | undefined): string => envUrl ?? providerUrl ?? DEFAULT_COOKOUT_URL;

  // 1. Token in the environment: COOKOUT_TOKEN first, then COOKOUT_SESSION.
  const envToken = nonEmpty(env.COOKOUT_TOKEN) ?? nonEmpty(env.COOKOUT_SESSION);
  if (envToken !== undefined) {
    return { url: urlWith(undefined), token: envToken, tokenSource: "env" };
  }

  const providersDir = deps.providersDir === undefined ? defaultProvidersDir() : deps.providersDir;
  if (providersDir === null) {
    return { url: urlWith(undefined), token: undefined, tokenSource: "none" };
  }
  const readFile = deps.readFile ?? defaultReadFile;

  const fromProvider = (identity: string): CookoutConfig | undefined => {
    const content = readFile(path.join(providersDir, `${identity}.env`));
    if (content === undefined) {
      return undefined;
    }
    const parsed = parseProviderEnv(content);
    const token = nonEmpty(parsed.token);
    if (token === undefined) {
      return undefined;
    }
    return { url: urlWith(normalizeUrl(parsed.url)), token, identity, tokenSource: "provider-env" };
  };

  // 2. COOKOUT_IDENTITY names the provider file. When set, it is authoritative: an unreadable file or one without a
  //    token resolves nothing rather than guessing another harness's identity.
  const requested = nonEmpty(env.COOKOUT_IDENTITY);
  if (requested !== undefined) {
    const identity = normalizeIdentity(requested);
    const resolved = identity === undefined ? undefined : fromProvider(identity);
    return resolved ?? { url: urlWith(undefined), token: undefined, tokenSource: "none" };
  }

  // 3. Detect the harness: environment markers first, then the parent process chain.
  const detectFromProcess = deps.detectFromProcess ?? (() => detectIdentityFromProcess());
  const detected = identityFromEnvMarkers(env) ?? detectFromProcess();
  if (detected !== undefined) {
    const normalized = normalizeIdentity(detected);
    const resolved = normalized === undefined ? undefined : fromProvider(normalized);
    if (resolved !== undefined) {
      return resolved;
    }
  }

  // 4. Last resort: the t3 provider file, when it exists.
  return fromProvider("t3") ?? { url: urlWith(undefined), token: undefined, tokenSource: "none" };
}

/** The message a tool returns (as token_missing) when readConfig resolved no credential. */
export function missingTokenMessage(): string {
  return (
    "No cookout token could be resolved for this MCP server. Set COOKOUT_TOKEN (an agent key or agent session token) " +
    "in the server's environment, or set COOKOUT_IDENTITY to a provider name to read " +
    "~/.config/cookout/providers/<identity>.env, or run inside a recognised harness with a matching provider file " +
    "(falling back to ~/.config/cookout/providers/t3.env). Then retry."
  );
}
