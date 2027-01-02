import type { AgentBinding, HubRunnerConfig } from "./config.ts";
import type { FetchLike, Identity, InboxItem } from "./board.ts";
import { buildMentionPrompt, threadTitle } from "./prompt.ts";
import { fetchIdentities, fetchInbox } from "./board.ts";

/** What the runner asks a T3 Code thread to be: the agent's provider and model, the project, and the first prompt. */
export interface LaunchRequest {
  readonly agent: string;
  readonly provider: string;
  readonly model: string;
  readonly project: string;
  readonly title: string;
  readonly prompt: string;
}

export interface LaunchResult {
  readonly threadId: string;
}

/** Starts a T3 Code thread for a mention. The default runs the `t3` CLI; tests pass a fake. */
export type LaunchThread = (request: LaunchRequest) => Promise<LaunchResult>;

export interface Dispatched {
  readonly threadId: string;
  /** ISO time of the dispatch. */
  readonly at: string;
}

/** What the runner remembers across restarts: the mentions it has already answered, per agent and message id. */
export interface RunnerState {
  readonly dispatched: Record<string, Record<string, Dispatched>>;
}

export interface Credentials {
  readonly url: string;
  readonly token: string;
}

export interface RunnerDeps {
  readonly fetch: FetchLike;
  readonly launchThread: LaunchThread;
  /** Current time in milliseconds. */
  readonly now: () => number;
  /** The board URL and token of an agent, from its provider env file; undefined when it has none. */
  readonly readCredentials: (agent: string) => Credentials | undefined;
  readonly loadState: () => RunnerState;
  readonly saveState: (state: RunnerState) => void;
  /** One JSON-ready event per line; defaults to nothing. */
  readonly log?: (event: Record<string, unknown>) => void;
}

export interface PollResult {
  readonly dispatched: readonly { readonly agent: string; readonly messageId: number; readonly threadId: string }[];
  readonly failed: readonly { readonly agent: string; readonly messageId: number; readonly error: string }[];
}

/** How many dispatched mentions are remembered per agent; older ones are forgotten. */
export const DISPATCHED_KEPT_PER_AGENT = 500;

export function emptyState(): RunnerState {
  return { dispatched: {} };
}

/** Parses a state file; anything malformed becomes an empty state rather than a crash. */
export function parseState(raw: unknown): RunnerState {
  if (typeof raw !== "object" || raw === null) {
    return emptyState();
  }
  const source = (raw as { dispatched?: unknown }).dispatched;
  if (typeof source !== "object" || source === null) {
    return emptyState();
  }
  const dispatched: Record<string, Record<string, Dispatched>> = {};
  for (const [agent, entries] of Object.entries(source as Record<string, unknown>)) {
    if (typeof entries !== "object" || entries === null) {
      continue;
    }
    const kept: Record<string, Dispatched> = {};
    for (const [id, entry] of Object.entries(entries as Record<string, unknown>)) {
      if (typeof entry !== "object" || entry === null) {
        continue;
      }
      const { threadId, at } = entry as { threadId?: unknown; at?: unknown };
      if (typeof threadId === "string" && typeof at === "string") {
        kept[id] = { at, threadId };
      }
    }
    dispatched[agent] = kept;
  }
  return { dispatched };
}

function authorName(item: InboxItem): string | undefined {
  const name = item.message.author?.name;
  return typeof name === "string" && name !== "" ? name : undefined;
}

function mentioned(item: InboxItem): boolean {
  return Array.isArray(item.reasons) && item.reasons.includes("mention");
}

function channelOf(item: InboxItem): string {
  return item.message.channel ?? item.channel?.name ?? "general";
}

/**
 * Watches each configured agent's cookout inbox and, when a person mentions the agent, starts a T3 Code thread on the
 * agent's provider with a prompt that answers the mention through the cookout MCP tools.
 *
 * A mention is dispatched once: its id is remembered in the state file. Only mentions by a human identity are
 * dispatched (so agents cannot wake each other in a loop), only mentions created at or after `notBefore` when set, and a
 * failed dispatch is retried after `retrySeconds`.
 */
export class HubRunner {
  private readonly config: HubRunnerConfig;
  private readonly deps: RunnerDeps;
  private readonly state: RunnerState;
  private readonly failedAt = new Map<string, number>();
  private readonly log: (event: Record<string, unknown>) => void;

  constructor(config: HubRunnerConfig, deps: RunnerDeps) {
    this.config = config;
    this.deps = deps;
    this.state = deps.loadState();
    this.log = deps.log ?? (() => {});
  }

  private prune(agent: string): void {
    const entries = this.state.dispatched[agent];
    if (entries === undefined) {
      return;
    }
    const ids = Object.keys(entries);
    for (const old of ids.slice(0, Math.max(0, ids.length - DISPATCHED_KEPT_PER_AGENT))) {
      delete entries[old];
    }
  }

  private async identities(first: Credentials): Promise<readonly Identity[]> {
    const listed = await fetchIdentities(this.deps.fetch, first.url, first.token);
    return Array.isArray(listed.identities) ? listed.identities : [];
  }

  /** One pass over every watched agent's inbox. */
  async pollOnce(): Promise<PollResult> {
    const dispatched: { agent: string; messageId: number; threadId: string }[] = [];
    const failed: { agent: string; messageId: number; error: string }[] = [];

    const watchers: { binding: AgentBinding; credentials: Credentials }[] = [];
    for (const binding of this.config.agents) {
      const credentials = this.deps.readCredentials(binding.agent);
      if (credentials === undefined) {
        this.log({ agent: binding.agent, reason: "no provider credentials", type: "agent_skipped" });
        continue;
      }
      watchers.push({ binding, credentials });
    }
    if (watchers.length === 0) {
      return { dispatched, failed };
    }

    let identities: readonly Identity[];
    try {
      identities = await this.identities(watchers[0]!.credentials);
    } catch (error) {
      this.log({ error: errorMessage(error), type: "identities_failed" });
      return { dispatched, failed };
    }
    const people = new Set(identities.filter((identity) => identity.kind === "human").map((identity) => identity.name));
    const displayNameOf = (agent: string): string | undefined =>
      identities.find((identity) => identity.name === agent)?.displayName;
    const notBefore = this.config.notBefore === undefined ? undefined : Date.parse(this.config.notBefore);

    for (const { binding, credentials } of watchers) {
      let inbox;
      try {
        inbox = await fetchInbox(this.deps.fetch, credentials.url, credentials.token);
      } catch (error) {
        this.log({ agent: binding.agent, error: errorMessage(error), type: "inbox_failed" });
        continue;
      }
      for (const item of inbox.items ?? []) {
        if (!mentioned(item)) {
          continue;
        }
        const author = authorName(item);
        if (author === undefined || !people.has(author)) {
          continue;
        }
        const messageId = item.message.id;
        if (typeof messageId !== "number") {
          continue;
        }
        const idKey = String(messageId);
        if (this.state.dispatched[binding.agent]?.[idKey] !== undefined) {
          continue;
        }
        if (notBefore !== undefined) {
          const created = Date.parse(item.message.createdAt ?? "");
          if (Number.isNaN(created) || created < notBefore) {
            continue;
          }
        }
        const failureKey = `${binding.agent}:${idKey}`;
        const failedAtMs = this.failedAt.get(failureKey);
        if (failedAtMs !== undefined && this.deps.now() - failedAtMs < this.config.retrySeconds * 1000) {
          continue;
        }

        const channel = channelOf(item);
        const threadId = typeof item.parent?.id === "number" ? item.parent.id : messageId;
        const request: LaunchRequest = {
          agent: binding.agent,
          model: binding.model,
          project: this.config.project,
          prompt: buildMentionPrompt({
            agent: binding.agent,
            author,
            channel,
            displayName: displayNameOf(binding.agent),
            messageId,
            text: item.message.text ?? "",
            threadId,
          }),
          provider: binding.provider,
          title: threadTitle(binding.agent, channel),
        };
        try {
          const launched = await this.deps.launchThread(request);
          (this.state.dispatched[binding.agent] ??= {})[idKey] = {
            at: new Date(this.deps.now()).toISOString(),
            threadId: launched.threadId,
          };
          this.prune(binding.agent);
          this.deps.saveState(this.state);
          this.failedAt.delete(failureKey);
          dispatched.push({ agent: binding.agent, messageId, threadId: launched.threadId });
          this.log({ agent: binding.agent, channel, messageId, t3ThreadId: launched.threadId, type: "dispatched" });
        } catch (error) {
          this.failedAt.set(failureKey, this.deps.now());
          failed.push({ agent: binding.agent, error: errorMessage(error), messageId });
          this.log({ agent: binding.agent, channel, error: errorMessage(error), messageId, type: "dispatch_failed" });
        }
      }
    }
    return { dispatched, failed };
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
