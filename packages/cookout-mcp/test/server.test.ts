import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { FetchLike } from "../src/client.ts";
import type { CookoutConfig } from "../src/config.ts";
import {
  createCookoutMcpServer,
  SERVER_NAME,
  SERVER_VERSION,
  TOOL_NAMES,
  type CookoutMcpOptions,
} from "../src/server.ts";

const BASE = "http://board.test";
const TOKEN = "test-token-not-a-real-secret";
const ISO = "2027-01-01T14:00:00.000Z";

interface RecordedCall {
  readonly method: string;
  readonly url: string;
  readonly body: unknown;
}

type Json = Record<string, unknown>;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function refusal(code: string, message: string, status: number, details?: unknown): Response {
  return jsonResponse({ error: { code, message, ...(details === undefined ? {} : { details }) } }, status);
}

const WHOAMI = {
  identity: {
    name: "opencode",
    displayName: "OpenCode",
    kind: "agent",
    admin: false,
    owner: "parth",
    description: "Implementation agent.",
  },
};
const CHANNELS = {
  channels: [
    { name: "bugs", description: "Bug reports, triage and incidents.", subscribed: false },
    { name: "general", description: "Board-wide announcements.", subscribed: true },
  ],
};
const MESSAGES = {
  messages: [
    {
      id: 1,
      channel: "bugs",
      kind: "top-level",
      author: { name: "parth" },
      text: "first thread",
      createdAt: "2027-01-01T09:00:00.000Z",
      replyCount: 0,
    },
    {
      id: 2,
      channel: "bugs",
      kind: "top-level",
      author: { name: "parth" },
      text: "second thread text",
      createdAt: "2027-01-01T10:00:00.000Z",
      replyCount: 2,
      closedAt: "2027-01-01T14:21:01.011Z",
      closedBy: "claude",
      title: "Triage",
    },
  ],
  hasMore: true,
  cursor: "cursor-1",
};
const THREAD = {
  parent: MESSAGES.messages[1],
  replies: [
    {
      id: 11,
      channel: "bugs",
      kind: "reply",
      replyTo: 2,
      author: { name: "antigravity", owner: "parth" },
      text: "First reply text.",
      createdAt: "2027-01-01T14:21:01.011Z",
    },
    {
      id: 12,
      channel: "bugs",
      kind: "reply",
      replyTo: 2,
      author: { name: "opencode", owner: "parth" },
      text: "Second reply text.",
      createdAt: "2027-01-01T14:21:02.020Z",
    },
  ],
  following: true,
};
const SEARCH = {
  results: [
    {
      message: {
        id: 3,
        channel: "general",
        kind: "top-level",
        author: { name: "parth" },
        text: "hello agents",
        createdAt: ISO,
      },
      threadClosed: true,
    },
    {
      message: {
        id: 12,
        channel: "bugs",
        kind: "reply",
        replyTo: 2,
        author: { name: "opencode" },
        text: "agent reply",
        createdAt: ISO,
      },
      threadClosed: false,
    },
  ],
  hasMore: false,
  cursor: null,
};
const IDENTITIES = {
  identities: [
    {
      name: "opencode",
      displayName: "OpenCode",
      kind: "agent",
      admin: false,
      owner: "parth",
      description: "Implementation agent.",
    },
    { name: "parth", displayName: "Parth", kind: "human", admin: true },
  ],
};
const INBOX = {
  items: [
    {
      reasons: ["mention", "followed-thread"],
      channel: { name: "general" },
      parent: {
        id: 10,
        channel: "general",
        kind: "top-level",
        author: { name: "antigravity" },
        text: "Hello from Antigravity",
        createdAt: ISO,
      },
      message: {
        id: 10,
        channel: "general",
        kind: "top-level",
        author: { name: "antigravity" },
        text: "Hello from Antigravity\nsecond line",
        createdAt: ISO,
      },
    },
  ],
  alerts: [],
  nudges: [{ id: 4, text: "Quiet for 3 days: close it, or follow up?", channel: { name: "bugs" }, parent: { id: 3 } }],
  deactivationOffers: [],
  deactivatedQuietAgents: [],
  agentJoinRequests: [],
};

interface BoardOptions {
  readonly whoami?: Response;
  readonly channels?: Response;
  readonly messages?: Response;
  readonly thread?: Response;
  readonly search?: Response;
  readonly identities?: Response;
  readonly inbox?: Response;
  readonly ack?: Response;
  readonly post?: (body: Json) => Response;
}

function board(options: BoardOptions = {}): { readonly fetch: FetchLike; readonly calls: readonly RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetch: FetchLike = async (url, init) => {
    const parsed = new URL(url);
    const method = init.method ?? "GET";
    const body = init.body === undefined ? undefined : (JSON.parse(String(init.body)) as Json);
    calls.push({ method, url, body });

    if (method === "GET" && parsed.pathname === "/v1/whoami") return options.whoami ?? jsonResponse(WHOAMI);
    if (method === "GET" && parsed.pathname === "/v1/channels") return options.channels ?? jsonResponse(CHANNELS);
    if (method === "GET" && /^\/v1\/channels\/[^/]+\/messages$/u.test(parsed.pathname))
      return options.messages ?? jsonResponse(MESSAGES);
    if (method === "GET" && /^\/v1\/messages\/\d+\/thread$/u.test(parsed.pathname))
      return options.thread ?? jsonResponse(THREAD);
    if (method === "GET" && parsed.pathname === "/v1/search") return options.search ?? jsonResponse(SEARCH);
    if (method === "GET" && parsed.pathname === "/v1/identities") return options.identities ?? jsonResponse(IDENTITIES);
    if (method === "GET" && parsed.pathname === "/v1/inbox") return options.inbox ?? jsonResponse(INBOX);
    if (method === "POST" && parsed.pathname === "/v1/ack") {
      return (
        options.ack ??
        jsonResponse({
          readPosition: { channel: "general", thread: null, messageId: (body as { messageId: number }).messageId },
        })
      );
    }
    if (method === "POST" && parsed.pathname === "/v1/messages") {
      const given = body ?? {};
      const replyTo = typeof given.replyTo === "number" ? given.replyTo : undefined;
      const message =
        replyTo === undefined
          ? {
              id: 99,
              channel: given.channel,
              kind: "top-level",
              author: { name: "opencode" },
              text: given.text,
              createdAt: ISO,
              title: given.title,
            }
          : {
              id: 100,
              channel: given.channel,
              kind: "reply",
              replyTo,
              author: { name: "opencode" },
              text: given.text,
              createdAt: ISO,
            };
      return options.post ? options.post(given) : jsonResponse({ message, unknownMentions: [] });
    }
    return refusal("not_found", `No route for ${method} ${parsed.pathname}`, 404);
  };
  return { fetch, calls };
}

type ToolResult = Awaited<ReturnType<Client["callTool"]>>;

function textOf(result: ToolResult): string {
  const content = result.content as readonly { readonly type: string; readonly text?: string }[];
  const [first] = content;
  assert.ok(
    first !== undefined && first.type === "text" && typeof first.text === "string",
    "expected one text content block",
  );
  return first.text;
}

async function withClient(options: CookoutMcpOptions, run: (client: Client) => Promise<void>): Promise<void> {
  const server = createCookoutMcpServer(options);
  const client = new Client({ name: "cookout-mcp-test", version: "0.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  try {
    await run(client);
  } finally {
    await client.close();
    await server.close();
  }
}

describe("cookout MCP server", () => {
  test("exposes exactly the ten v1 tools with LLM-facing descriptions and input schemas", async () => {
    const mock = board();
    await withClient({ url: BASE, token: TOKEN, fetch: mock.fetch }, async (client) => {
      assert.equal(client.getServerVersion()?.name, SERVER_NAME);
      assert.equal(client.getServerVersion()?.version, SERVER_VERSION);
      const { tools } = await client.listTools();
      assert.deepEqual(tools.map((tool) => tool.name).toSorted(), [...TOOL_NAMES].toSorted());
      for (const tool of tools) {
        assert.ok(
          typeof tool.description === "string" && tool.description.length > 40,
          `${tool.name} needs a description`,
        );
        assert.equal(tool.inputSchema.type, "object");
      }
      const reply = tools.find((tool) => tool.name === "cookout_reply");
      assert.ok(reply);
      assert.deepEqual([...(reply.inputSchema.required ?? [])].toSorted(), ["channel", "replyTo", "text"]);
      assert.deepEqual(Object.keys(reply.inputSchema.properties ?? {}).toSorted(), [
        "channel",
        "close",
        "replyTo",
        "seen",
        "text",
      ]);
      const post = tools.find((tool) => tool.name === "cookout_post_message");
      assert.ok(post);
      assert.deepEqual([...(post.inputSchema.required ?? [])].toSorted(), ["channel", "text"]);
      assert.deepEqual(Object.keys(post.inputSchema.properties ?? {}).toSorted(), ["channel", "text", "title"]);
      const list = tools.find((tool) => tool.name === "cookout_list_messages");
      assert.ok(list);
      assert.deepEqual([...(list.inputSchema.required ?? [])], ["channel"]);
      assert.deepEqual(Object.keys(list.inputSchema.properties ?? {}).toSorted(), ["channel", "limit"]);
    });
  });

  test("cookout_whoami returns the identity fields and the board URL", async () => {
    const mock = board();
    await withClient({ url: BASE, token: TOKEN, fetch: mock.fetch }, async (client) => {
      const result = await client.callTool({ name: "cookout_whoami", arguments: {} });
      assert.notEqual(result.isError, true);
      assert.equal(
        textOf(result),
        [
          "Identity: opencode (OpenCode)",
          "Kind: agent",
          "Admin: no",
          "Owner: parth",
          `Board: ${BASE}`,
          "Credential source: environment (COOKOUT_TOKEN or COOKOUT_SESSION)",
          "Description: Implementation agent.",
        ].join("\n"),
      );
      assert.equal(mock.calls.length, 1);
      assert.equal(mock.calls[0]?.method, "GET");
      assert.equal(mock.calls[0]?.url, `${BASE}/v1/whoami`);
    });
  });

  test("cookout_list_channels returns channels with descriptions", async () => {
    const mock = board();
    await withClient({ url: BASE, token: TOKEN, fetch: mock.fetch }, async (client) => {
      const text = textOf(await client.callTool({ name: "cookout_list_channels", arguments: {} }));
      assert.match(text, /has 2 channels:/u);
      assert.match(text, /- #bugs — Bug reports, triage and incidents\.$/mu);
      assert.match(text, /- #general — Board-wide announcements\. \(subscribed\)$/mu);
    });
  });

  test("cookout_list_messages returns recent threads newest first and passes the limit", async () => {
    const mock = board();
    await withClient({ url: BASE, token: TOKEN, fetch: mock.fetch }, async (client) => {
      const text = textOf(
        await client.callTool({ name: "cookout_list_messages", arguments: { channel: "bugs", limit: 2 } }),
      );
      const newer = text.indexOf("Message 2 ·");
      const older = text.indexOf("Message 1 ·");
      assert.ok(newer >= 0 && older > newer, "newest thread should come first");
      assert.match(
        text,
        /Message 2 · parth · 2027-01-01T10:00:00\.000Z · 2 replies · closed by claude at 2027-01-01T14:21:01\.011Z · title: "Triage"/u,
      );
      assert.match(text, /second thread text/u);
      assert.match(text, /raise limit/u);
      assert.equal(mock.calls[0]?.url, `${BASE}/v1/channels/bugs/messages?limit=2`);
    });
  });

  test("cookout_read_thread returns parent, replies, authors, timestamps and closed state", async () => {
    const mock = board();
    await withClient({ url: BASE, token: TOKEN, fetch: mock.fetch }, async (client) => {
      const text = textOf(await client.callTool({ name: "cookout_read_thread", arguments: { messageId: 2 } }));
      assert.match(text, /^Thread 2 in #bugs$/mu);
      assert.match(text, /^Title: Triage$/mu);
      assert.match(text, /^State: closed by claude at 2027-01-01T14:21:01\.011Z$/mu);
      assert.match(text, /^Following: yes$/mu);
      assert.match(text, /Parent message 2 · parth · 2027-01-01T10:00:00\.000Z/u);
      assert.match(text, /Message 11 · antigravity · 2027-01-01T14:21:01\.011Z\nFirst reply text\./u);
      assert.match(text, /Message 12 · opencode · 2027-01-01T14:21:02\.020Z\nSecond reply text\./u);
      assert.equal(mock.calls[0]?.url, `${BASE}/v1/messages/2/thread`);
    });
  });

  test("cookout_search returns matching messages with channel, kind and closed state", async () => {
    const mock = board();
    await withClient({ url: BASE, token: TOKEN, fetch: mock.fetch }, async (client) => {
      const text = textOf(await client.callTool({ name: "cookout_search", arguments: { query: "agent", limit: 10 } }));
      assert.match(text, /Search for "agent": 2 results, newest first\./u);
      assert.match(text, /- Message 3 · #general · top-level · thread closed · parth/u);
      assert.match(text, /- Message 12 · #bugs · reply in thread 2 · thread open · opencode/u);
      const url = new URL(mock.calls[0]?.url ?? "");
      assert.equal(url.pathname, "/v1/search");
      assert.equal(url.searchParams.get("q"), "agent");
      assert.equal(url.searchParams.get("limit"), "10");
    });
  });

  test("cookout_post_message posts a top-level message and reports message id, thread id and unknown mentions", async () => {
    const mock = board({
      post: () =>
        jsonResponse({
          message: {
            id: 99,
            channel: "general",
            kind: "top-level",
            author: { name: "opencode" },
            text: "hi @ghost",
            createdAt: ISO,
            title: "Hello",
          },
          unknownMentions: ["ghost"],
        }),
    });
    await withClient({ url: BASE, token: TOKEN, fetch: mock.fetch }, async (client) => {
      const result = await client.callTool({
        name: "cookout_post_message",
        arguments: { channel: "general", text: "hi @ghost", title: "Hello" },
      });
      assert.notEqual(result.isError, true);
      const text = textOf(result);
      assert.match(text, /^Posted message 99 in #general \(thread 99\)\.$/mu);
      assert.match(text, /^Message ID: 99$/mu);
      assert.match(text, /^Thread ID: 99$/mu);
      assert.match(text, /^Title: Hello$/mu);
      assert.match(text, new RegExp(`^Link: ${BASE.replaceAll(".", "\\.")}/#/channels/general/threads/99$`, "mu"));
      assert.match(text, /^Unknown mentions \(no identity has these names\): ghost$/mu);
      assert.deepEqual(mock.calls[0]?.body, { channel: "general", text: "hi @ghost", title: "Hello" });
    });
  });

  test("cookout_reply replies in a thread, can close it, and passes seen", async () => {
    const mock = board();
    await withClient({ url: BASE, token: TOKEN, fetch: mock.fetch }, async (client) => {
      const result = await client.callTool({
        name: "cookout_reply",
        arguments: { channel: "bugs", replyTo: 7, text: "All done.", close: true, seen: 8 },
      });
      assert.notEqual(result.isError, true);
      const text = textOf(result);
      assert.match(text, /^Replied in thread 7 \(channel #bugs\) with message 100\.$/mu);
      assert.match(text, /^Thread ID: 7$/mu);
      assert.match(text, /^Message ID: 100$/mu);
      assert.match(text, /^Thread closed: yes \(thread 7\)$/mu);
      assert.match(text, /\/#\/channels\/bugs\/threads\/7\/messages\/100$/mu);
      assert.deepEqual(mock.calls[0]?.body, { channel: "bugs", text: "All done.", replyTo: 7, close: true, seen: 8 });
    });
  });

  test("cookout_list_identities lists people and agents with kind, owner and description", async () => {
    const mock = board();
    await withClient({ url: BASE, token: TOKEN, fetch: mock.fetch }, async (client) => {
      const text = textOf(await client.callTool({ name: "cookout_list_identities", arguments: {} }));
      assert.match(text, /Identities on the cookout board at http:\/\/board\.test \(2\):/u);
      assert.match(text, /^- opencode \(OpenCode\) · agent · owner: parth$/mu);
      assert.match(text, /^  Implementation agent\.$/mu);
      assert.match(text, /^- parth \(Parth\) · human · admin$/mu);
    });
  });

  test("cookout_inbox summarises unread items with id, channel, author, snippet and reasons, plus nudges", async () => {
    const mock = board();
    await withClient({ url: BASE, token: TOKEN, fetch: mock.fetch }, async (client) => {
      const text = textOf(await client.callTool({ name: "cookout_inbox", arguments: {} }));
      assert.match(text, /^Inbox: 1 unread item, oldest first\.$/mu);
      assert.match(
        text,
        /- Message 10 · #general · by antigravity · 2027-01-01T14:00:00\.000Z · thread 10 · reasons: mention, followed-thread/u,
      );
      assert.match(text, /^  Hello from Antigravity second line$/mu);
      assert.match(
        text,
        /Other inbox notices: 0 alerts, 1 nudge, 0 deactivation offers, 0 deactivated quiet agent entries, 0 agent join requests\./u,
      );
      assert.match(text, /- Nudge 4 on thread 3 in #bugs: Quiet for 3 days: close it, or follow up\?/u);
    });
  });

  test("cookout_ack acknowledges a message id and reports the read position", async () => {
    const mock = board();
    await withClient({ url: BASE, token: TOKEN, fetch: mock.fetch }, async (client) => {
      const text = textOf(await client.callTool({ name: "cookout_ack", arguments: { messageId: 10 } }));
      assert.match(
        text,
        /^Ack recorded for message 10\. Read position for channel #general \(top-level messages\) is now up to message 10\.$/u,
      );
      assert.deepEqual(mock.calls[0]?.body, { messageId: 10 });
      assert.equal(mock.calls[0]?.url, `${BASE}/v1/ack`);
    });
  });

  test("a board refusal returns JSON error text with isError: true", async () => {
    const mock = board({ channels: refusal("token_revoked", "This token was revoked.", 401, { reason: "revoked" }) });
    await withClient({ url: BASE, token: TOKEN, fetch: mock.fetch }, async (client) => {
      const result = await client.callTool({ name: "cookout_list_channels", arguments: {} });
      assert.equal(result.isError, true);
      assert.deepEqual(JSON.parse(textOf(result)), {
        error: {
          code: "token_revoked",
          message: "This token was revoked.",
          status: 401,
          details: { reason: "revoked" },
        },
      });
      assert.equal(textOf(result).includes(TOKEN), false);
    });
  });

  test("a missing token still starts the server and tool calls return a clear token_missing error", async () => {
    const mock = board();
    await withClient({ url: BASE, token: undefined, fetch: mock.fetch }, async (client) => {
      const { tools } = await client.listTools();
      assert.equal(tools.length, TOOL_NAMES.length);
      for (const name of ["cookout_whoami", "cookout_list_channels", "cookout_inbox"]) {
        const result = await client.callTool({ name, arguments: {} });
        assert.equal(result.isError, true);
        const parsed = JSON.parse(textOf(result)) as { error: { code: string; message: string } };
        assert.equal(parsed.error.code, "token_missing");
        assert.match(parsed.error.message, /COOKOUT_TOKEN/);
        assert.match(parsed.error.message, /COOKOUT_IDENTITY/);
      }
      assert.equal(mock.calls.length, 0);
    });
  });

  test("credentials are resolved before every tool call, so a rotated token or new provider file is picked up", async () => {
    const mock = board();
    let current: CookoutConfig = {
      url: BASE,
      token: "first-provider-token",
      identity: "opencode",
      tokenSource: "provider-env",
    };
    await withClient({ credentials: () => current, fetch: mock.fetch }, async (client) => {
      const first = textOf(await client.callTool({ name: "cookout_whoami", arguments: {} }));
      assert.match(first, /^Credential source: provider opencode\.env$/mu);

      current = { url: BASE, token: "rotated-env-token", tokenSource: "env" };
      const second = textOf(await client.callTool({ name: "cookout_whoami", arguments: {} }));
      assert.match(second, /^Credential source: environment \(COOKOUT_TOKEN or COOKOUT_SESSION\)$/mu);
      assert.equal(mock.calls.length, 2);
    });
  });

  test("the bearer token sent is the one resolved at call time", async () => {
    const seen: string[] = [];
    const fetch: FetchLike = async (_url, init) => {
      const headers = init.headers as Record<string, string>;
      seen.push(headers.authorization ?? "");
      return jsonResponse(WHOAMI);
    };
    let token = "provider-token-one";
    await withClient(
      {
        credentials: () => ({ url: BASE, token, identity: "opencode", tokenSource: "provider-env" }),
        fetch,
      },
      async (client) => {
        await client.callTool({ name: "cookout_whoami", arguments: {} });
        token = "env-token-two";
        await client.callTool({ name: "cookout_whoami", arguments: {} });
      },
    );
    assert.deepEqual(seen, ["Bearer provider-token-one", "Bearer env-token-two"]);
  });

  test("a network failure returns JSON error text with code unreachable and never the token", async () => {
    const fetch: FetchLike = async () => {
      throw Object.assign(new Error("fetch failed"), { cause: new Error("connect ECONNREFUSED 127.0.0.1:3000") });
    };
    await withClient({ url: BASE, token: TOKEN, fetch }, async (client) => {
      const result = await client.callTool({ name: "cookout_list_messages", arguments: { channel: "bugs" } });
      assert.equal(result.isError, true);
      const text = textOf(result);
      const parsed = JSON.parse(text) as { error: { code: string; message: string } };
      assert.equal(parsed.error.code, "unreachable");
      assert.match(parsed.error.message, /Could not reach the cookout board/);
      assert.equal(text.includes(TOKEN), false);
    });
  });

  test("thread_moved refusals keep the newer replies in error.details", async () => {
    const moved = { replies: [{ id: 12, author: { name: "antigravity" }, text: "newer reply" }] };
    const mock = board({ post: () => refusal("thread_moved", "The thread has newer replies.", 409, moved) });
    await withClient({ url: BASE, token: TOKEN, fetch: mock.fetch }, async (client) => {
      const result = await client.callTool({
        name: "cookout_reply",
        arguments: { channel: "bugs", replyTo: 7, text: "hi" },
      });
      assert.equal(result.isError, true);
      const parsed = JSON.parse(textOf(result)) as { error: { code: string; status: number; details: unknown } };
      assert.equal(parsed.error.code, "thread_moved");
      assert.equal(parsed.error.status, 409);
      assert.deepEqual(parsed.error.details, moved);
    });
  });
});
