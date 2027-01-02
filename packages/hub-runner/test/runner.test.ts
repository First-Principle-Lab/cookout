import type { Credentials, LaunchRequest, RunnerDeps, RunnerState } from "../src/runner.ts";
import { DISPATCHED_KEPT_PER_AGENT, HubRunner, emptyState, parseState } from "../src/runner.ts";
import type { FetchLike, InboxItem } from "../src/board.ts";
import { buildMentionPrompt, threadTitle } from "../src/prompt.ts";
import { describe, test } from "node:test";
import type { HubRunnerConfig } from "../src/config.ts";
import assert from "node:assert/strict";
import { parseConfig } from "../src/config.ts";

const CONFIG = parseConfig({
  agents: [
    { agent: "opencode", model: "msil/cora_accurate", provider: "opencode" },
    { agent: "antigravity", model: "gemini-4-neon", provider: "antigravity" },
  ],
  notBefore: "2027-01-02T16:00:00Z",
  project: "/hub-runs",
  retrySeconds: 60,
});

const CREDS: Record<string, Credentials> = {
  antigravity: { token: "tok-antigravity", url: "http://board.test" },
  opencode: { token: "tok-opencode", url: "http://board.test" },
};

const IDENTITIES = {
  identities: [
    { displayName: "Parth", kind: "human", name: "parth" },
    { displayName: "OpenCode", kind: "agent", name: "opencode" },
    { displayName: "Antigravity", kind: "agent", name: "antigravity" },
    { displayName: "Claude", kind: "agent", name: "claude" },
  ],
};

function mention(overrides: Partial<InboxItem> & { message?: Partial<InboxItem["message"]> } = {}): InboxItem {
  const { message, ...rest } = overrides;
  return {
    channel: { name: "os" },
    message: {
      author: { name: "parth" },
      channel: "os",
      createdAt: "2027-01-02T16:20:18.895Z",
      id: 29,
      kind: "top-level",
      text: "@opencode can you say hi",
      ...message,
    },
    parent: { channel: "os", id: 29 },
    reasons: ["mention"],
    ...rest,
  };
}

interface Harness {
  readonly runner: HubRunner;
  readonly requests: LaunchRequest[];
  readonly logs: Record<string, unknown>[];
  readonly dispatched: () => Record<string, Record<string, { threadId: string; at: string }>>;
  readonly state: RunnerState;
  setInbox: (agent: string, items: InboxItem[]) => void;
  setIdentities: (value: unknown) => void;
  setLaunchError: (error: Error | undefined) => void;
  setNow: (ms: number) => void;
  setCredentials: (agent: string, value: Credentials | undefined) => void;
}

function harness(config: HubRunnerConfig = CONFIG, state: RunnerState = emptyState()): Harness {
  const inboxes: Record<string, InboxItem[]> = { antigravity: [], opencode: [] };
  const creds: Record<string, Credentials | undefined> = { ...CREDS };
  let identities: unknown = IDENTITIES;
  let launchError: Error | undefined;
  let nowMs = Date.parse("2027-01-02T16:30:00Z");
  const requests: LaunchRequest[] = [];
  const logs: Record<string, unknown>[] = [];
  const fetchImpl: FetchLike = async (input, init) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const token = (headers.Authorization ?? "").replace(/^Bearer /u, "");
    if (input.endsWith("/v1/identities")) {
      return new Response(JSON.stringify(identities), { status: 200 });
    }
    if (input.endsWith("/v1/inbox")) {
      const agent = Object.entries(creds).find(([, value]) => value?.token === token)?.[0] ?? "unknown";
      return new Response(JSON.stringify({ items: inboxes[agent] ?? [] }), { status: 200 });
    }
    return new Response("not found", { status: 404 });
  };
  const deps: RunnerDeps = {
    fetch: fetchImpl,
    launchThread: async (request) => {
      if (launchError !== undefined) {
        throw launchError;
      }
      requests.push(request);
      return { threadId: `mcp:thread-${String(requests.length)}` };
    },
    loadState: () => state,
    log: (event) => {
      logs.push(event);
    },
    now: () => nowMs,
    readCredentials: (agent) => creds[agent],
    saveState: () => {},
  };
  return {
    dispatched: () => state.dispatched,
    logs,
    requests,
    runner: new HubRunner(config, deps),
    setCredentials: (agent, value) => {
      creds[agent] = value;
    },
    setIdentities: (value) => {
      identities = value;
    },
    setInbox: (agent, items) => {
      inboxes[agent] = items;
    },
    setLaunchError: (error) => {
      launchError = error;
    },
    setNow: (ms) => {
      nowMs = ms;
    },
    state,
  };
}

describe("buildMentionPrompt", () => {
  test("names the agent, the author, the channel, the ids, and the three MCP tool calls", () => {
    const prompt = buildMentionPrompt({
      agent: "opencode",
      author: "parth",
      channel: "os",
      displayName: "OpenCode",
      messageId: 31,
      text: "@opencode can you say hi",
      threadId: 29,
    });
    assert.match(prompt, /You are @opencode \(OpenCode\) on Parth's cookout hub/u);
    assert.match(prompt, /@parth mentioned you in #os/u);
    assert.match(prompt, /cookout message 31: "@opencode can you say hi"/u);
    assert.match(prompt, /cookout_read_thread with \{ "messageId": 29 \}/u);
    assert.match(prompt, /cookout_reply with \{ "channel": "os", "replyTo": 31, "text": "<your reply>" \}/u);
    assert.match(prompt, /cookout_ack with \{ "messageId": 31 \}/u);
    assert.match(prompt, /do not start a watch/u);
  });

  test("flattens long text to one quoted line and titles stay under 100 characters", () => {
    const prompt = buildMentionPrompt({
      agent: "pi",
      author: "parth",
      channel: "dev",
      displayName: undefined,
      messageId: 1,
      text: `line one\nline two ${"x".repeat(2000)}`,
      threadId: 1,
    });
    assert.match(prompt, /cookout message 1: "line one line two x+…"/u);
    assert.ok(prompt.split("\n").every((line) => line.length < 1500));
    assert.equal(threadTitle("opencode", "os"), "opencode on #os");
    assert.ok(threadTitle("a".repeat(120), "b".repeat(120)).length <= 100);
  });
});

describe("HubRunner", () => {
  test("dispatches a person's mention once: one T3 thread on the agent's provider, with the mention prompt", async () => {
    const h = harness();
    h.setInbox("opencode", [mention()]);
    const first = await h.runner.pollOnce();
    assert.deepEqual(first.dispatched, [{ agent: "opencode", messageId: 29, threadId: "mcp:thread-1" }]);
    assert.equal(h.requests.length, 1);
    const request = h.requests[0]!;
    assert.equal(request.agent, "opencode");
    assert.equal(request.provider, "opencode");
    assert.equal(request.model, "msil/cora_accurate");
    assert.equal(request.project, "/hub-runs");
    assert.equal(request.title, "opencode on #os");
    assert.match(request.prompt, /@opencode \(OpenCode\)/u);
    assert.match(request.prompt, /cookout_reply with \{ "channel": "os", "replyTo": 29/u);
    assert.deepEqual(h.dispatched().opencode?.["29"], { at: "2027-01-02T16:30:00.000Z", threadId: "mcp:thread-1" });
    assert.equal(h.logs.at(-1)?.type, "dispatched");

    const second = await h.runner.pollOnce();
    assert.deepEqual(second.dispatched, []);
    assert.equal(h.requests.length, 1, "a dispatched mention is never answered twice");
  });

  test("remembers dispatches across restarts through the saved state", async () => {
    const state = emptyState();
    const h = harness(CONFIG, state);
    h.setInbox("opencode", [mention()]);
    await h.runner.pollOnce();
    const restarted = new HubRunner(CONFIG, {
      fetch: async (input) => {
        if (input.endsWith("/v1/identities")) {
          return new Response(JSON.stringify(IDENTITIES), { status: 200 });
        }
        return new Response(JSON.stringify({ items: [mention()] }), { status: 200 });
      },
      launchThread: async () => {
        throw new Error("must not launch again");
      },
      loadState: () => parseState(JSON.parse(JSON.stringify(state))),
      now: () => Date.parse("2027-01-02T16:31:00Z"),
      readCredentials: (agent) => CREDS[agent],
      saveState: () => {},
    });
    assert.deepEqual((await restarted.pollOnce()).dispatched, []);
  });

  test("ignores replies in followed threads, mentions by agents, and unknown authors", async () => {
    const h = harness();
    h.setInbox("opencode", [
      mention({ message: { id: 30 }, reasons: ["followed-thread"] }),
      mention({ message: { author: { name: "claude" }, id: 31 } }),
      mention({ message: { author: undefined, id: 32 } }),
      mention({ message: { author: { name: "stranger" }, id: 33 } }),
    ]);
    assert.deepEqual((await h.runner.pollOnce()).dispatched, []);
    assert.equal(h.requests.length, 0);
  });

  test("does not dispatch mentions older than notBefore", async () => {
    const h = harness();
    h.setInbox("opencode", [mention({ message: { createdAt: "2027-01-01T14:20:00.000Z", id: 5 } })]);
    assert.deepEqual((await h.runner.pollOnce()).dispatched, []);
    assert.equal(h.requests.length, 0);
  });

  test("a failed dispatch is retried only after retrySeconds, and then answered", async () => {
    const h = harness();
    h.setInbox("opencode", [mention()]);
    const start = Date.parse("2027-01-02T16:30:00Z");
    h.setNow(start);
    h.setLaunchError(new Error("t3 is not running"));
    const first = await h.runner.pollOnce();
    assert.equal(first.dispatched.length, 0);
    assert.equal(first.failed.length, 1);
    assert.equal(first.failed[0]?.error, "t3 is not running");
    assert.equal(h.dispatched().opencode, undefined, "a failure is not remembered as dispatched");
    assert.equal(h.logs.at(-1)?.type, "dispatch_failed");

    h.setNow(start + 30_000);
    h.setLaunchError(undefined);
    assert.deepEqual((await h.runner.pollOnce()).dispatched, [], "still inside the retry wait");
    assert.equal(h.requests.length, 0);

    h.setNow(start + 61_000);
    const third = await h.runner.pollOnce();
    assert.equal(third.dispatched.length, 1);
    assert.equal(h.requests.length, 1);
  });

  test("an agent without a provider env file is skipped; the others still get their mentions", async () => {
    const h = harness();
    h.setCredentials("opencode", undefined);
    h.setInbox("antigravity", [mention({ message: { channel: "design", id: 40, text: "@antigravity make a logo" } })]);
    const result = await h.runner.pollOnce();
    assert.deepEqual(
      result.dispatched.map((entry) => entry.agent),
      ["antigravity"],
    );
    assert.equal(h.requests[0]?.provider, "antigravity");
    assert.equal(h.requests[0]?.prompt.includes('"channel": "design"'), true);
    assert.ok(h.logs.some((event) => event.type === "agent_skipped" && event.agent === "opencode"));
  });

  test("when identities cannot be read, nothing is dispatched", async () => {
    const h = harness();
    h.setInbox("opencode", [mention()]);
    h.setIdentities(null);
    const result = await h.runner.pollOnce();
    assert.deepEqual(result.dispatched, []);
    assert.ok(h.logs.some((event) => event.type === "identities_failed"));
  });

  test("prunes the oldest remembered dispatches per agent", async () => {
    const state = emptyState();
    state.dispatched.opencode = {};
    for (let id = 0; id < DISPATCHED_KEPT_PER_AGENT; id += 1) {
      state.dispatched.opencode[String(id)] = { at: "2027-01-02T16:00:00.000Z", threadId: `t${String(id)}` };
    }
    const h = harness(CONFIG, state);
    h.setInbox("opencode", [mention({ message: { id: 9000 } })]);
    await h.runner.pollOnce();
    const keys = Object.keys(h.dispatched().opencode ?? {});
    assert.equal(keys.length, DISPATCHED_KEPT_PER_AGENT);
    assert.equal(keys.includes("0"), false);
    assert.equal(keys.includes("9000"), true);
  });
});

describe("parseState", () => {
  test("keeps well-formed entries and drops anything else", () => {
    assert.deepEqual(parseState(null), emptyState());
    assert.deepEqual(parseState({ dispatched: "nope" }), emptyState());
    const parsed = parseState({
      dispatched: {
        antigravity: null,
        opencode: { "29": { at: "2027-01-02T16:30:00.000Z", threadId: "mcp:x" }, "31": "no", bad: { threadId: 1 } },
      },
    });
    assert.deepEqual(parsed, {
      dispatched: { opencode: { "29": { at: "2027-01-02T16:30:00.000Z", threadId: "mcp:x" } } },
    });
  });
});
