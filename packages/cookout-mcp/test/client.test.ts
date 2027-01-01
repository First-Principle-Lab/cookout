import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createCookoutApi, type FetchLike } from "../src/client.ts";
import {
  detectIdentityFromProcess,
  identityFromEnvMarkers,
  identityOfProcess,
  parseProviderEnv,
  readConfig,
  type ConfigDeps,
} from "../src/config.ts";
import { CookoutApiError, refusalOf } from "../src/errors.ts";

const BASE = "http://board.test";
const TOKEN = "test-token-not-a-real-secret";

interface RecordedCall {
  readonly url: string;
  readonly init: RequestInit;
}

function mockFetch(responder: (url: string, init: RequestInit, callIndex: number) => Response | Promise<Response>): {
  readonly fetch: FetchLike;
  readonly calls: readonly RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return responder(url, init, calls.length - 1);
  };
  return { fetch, calls };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function headersOf(call: RecordedCall): Record<string, string> {
  return call.init.headers as Record<string, string>;
}

const NO_PROVIDERS: ConfigDeps = { providersDir: null, detectFromProcess: () => undefined };

describe("readConfig", () => {
  test("defaults the URL to http://localhost:3000 and leaves the token undefined", () => {
    assert.deepEqual(readConfig({}, NO_PROVIDERS), {
      url: "http://localhost:3000",
      token: undefined,
      tokenSource: "none",
    });
  });

  test("trims the URL and strips trailing slashes", () => {
    assert.deepEqual(readConfig({ COOKOUT_URL: "  https://board.example.com///  " }, NO_PROVIDERS), {
      url: "https://board.example.com",
      token: undefined,
      tokenSource: "none",
    });
  });

  test("prefers COOKOUT_TOKEN and falls back to COOKOUT_SESSION", () => {
    assert.equal(
      readConfig({ COOKOUT_TOKEN: "agent-key", COOKOUT_SESSION: "session-token" }, NO_PROVIDERS).token,
      "agent-key",
    );
    assert.equal(readConfig({ COOKOUT_SESSION: "session-token" }, NO_PROVIDERS).token, "session-token");
  });

  test("treats blank values as unset", () => {
    assert.deepEqual(readConfig({ COOKOUT_URL: "   ", COOKOUT_TOKEN: "  ", COOKOUT_SESSION: "" }, NO_PROVIDERS), {
      url: "http://localhost:3000",
      token: undefined,
      tokenSource: "none",
    });
  });

  test("an explicit token wins over any provider file", () => {
    const config = readConfig(
      { COOKOUT_TOKEN: "explicit-token", COOKOUT_IDENTITY: "opencode" },
      {
        providersDir: "/providers",
        readFile: () => "export COOKOUT_TOKEN=file-token\n",
      },
    );
    assert.deepEqual(config, { url: "http://localhost:3000", token: "explicit-token", tokenSource: "env" });
  });

  test("COOKOUT_IDENTITY reads that provider's env file", () => {
    const files: Record<string, string> = { "/providers/opencode.env": "export COOKOUT_TOKEN=file-token\n" };
    const config = readConfig(
      { COOKOUT_IDENTITY: "opencode" },
      { providersDir: "/providers", readFile: (file) => files[file] },
    );
    assert.deepEqual(config, {
      url: "http://localhost:3000",
      token: "file-token",
      identity: "opencode",
      tokenSource: "provider-env",
    });
  });

  test("env markers pick the harness's own provider file", () => {
    const readFile = (file: string) => (file === "/providers/claude.env" ? "COOKOUT_TOKEN=claude-token\n" : undefined);
    const config = readConfig(
      { CLAUDECODE: "1" },
      { providersDir: "/providers", readFile, detectFromProcess: () => "should-not-be-asked" },
    );
    assert.equal(config.token, "claude-token");
    assert.equal(config.identity, "claude");
    assert.equal(config.tokenSource, "provider-env");
  });

  test("falls back to the process ancestry when no marker matches", () => {
    const readFile = (file: string) =>
      file === "/providers/antigravity.env" ? "COOKOUT_TOKEN=agy-token\n" : undefined;
    const config = readConfig({}, { providersDir: "/providers", readFile, detectFromProcess: () => "antigravity" });
    assert.equal(config.token, "agy-token");
    assert.equal(config.identity, "antigravity");
  });

  test("falls back to t3.env when nothing is recognised and the file exists", () => {
    const readFile = (file: string) =>
      file === "/providers/t3.env"
        ? "export COOKOUT_URL=http://hub.test:3000\nexport COOKOUT_TOKEN=t3-token\n"
        : undefined;
    const config = readConfig({}, { providersDir: "/providers", readFile, detectFromProcess: () => undefined });
    assert.deepEqual(config, {
      url: "http://hub.test:3000",
      token: "t3-token",
      identity: "t3",
      tokenSource: "provider-env",
    });
  });

  test("a provider file without a token leaves the token undefined", () => {
    const config = readConfig(
      { COOKOUT_IDENTITY: "opencode" },
      { providersDir: "/providers", readFile: () => "# empty\n" },
    );
    assert.equal(config.token, undefined);
    assert.equal(config.tokenSource, "none");
  });
});

describe("provider env parsing and harness detection", () => {
  test("parses export lines, quotes and comments; ignores other keys", () => {
    const parsed = parseProviderEnv(
      [
        "# comment",
        "export COOKOUT_URL='http://hub.test:3000/'",
        'export COOKOUT_TOKEN="tok-en-123"',
        "export SOMETHING_ELSE=nope",
        "",
      ].join("\n"),
    );
    assert.deepEqual(parsed, { url: "http://hub.test:3000", token: "tok-en-123" });
  });

  test("reads the harness from environment markers", () => {
    assert.equal(identityFromEnvMarkers({ CLAUDECODE: "1" }), "claude");
    assert.equal(identityFromEnvMarkers({ OPENCODE: "1" }), "opencode");
    assert.equal(identityFromEnvMarkers({ CODEX_THREAD_ID: "t-1" }), "codex");
    assert.equal(identityFromEnvMarkers({ CODEX_HOME: "/tmp/codex" }), "codex");
    assert.equal(identityFromEnvMarkers({ ANTIGRAVITY_SESSION: "x" }), "antigravity");
    assert.equal(identityFromEnvMarkers({ GEMINI_CLI: "1" }), "antigravity");
    assert.equal(identityFromEnvMarkers({}), undefined);
  });

  test("maps process names and command lines to provider identities", () => {
    assert.equal(identityOfProcess("claude", "/usr/bin/claude --print"), "claude");
    assert.equal(identityOfProcess("node", "/usr/lib/opencode/opencode serve"), "opencode");
    assert.equal(identityOfProcess("codex", "/home/x/.codex/bin/codex exec"), "codex");
    assert.equal(identityOfProcess("agy", "/home/x/.local/bin/agy -p hi"), "antigravity");
    assert.equal(identityOfProcess("goose", "goose acp"), "goose");
    assert.equal(identityOfProcess("omp", "/mise/omp --mode acp"), "omypi");
    assert.equal(identityOfProcess("pi", "/home/x/pi/agent/bin/pi"), "pi");
    assert.equal(identityOfProcess("bash", "/usr/bin/bash"), undefined);
    assert.equal(identityOfProcess("t3code", "/tmp/.mount/t3code --require app.asar"), undefined);
  });

  test("process detection is safe on this machine (no harness ancestor in tests, never throws)", () => {
    const detected = detectIdentityFromProcess();
    assert.ok(detected === undefined || typeof detected === "string");
  });
});

describe("request building", () => {
  test("whoami sends GET /v1/whoami with the bearer token and JSON content type", async () => {
    const { fetch, calls } = mockFetch(() =>
      jsonResponse({ identity: { name: "opencode", kind: "agent", admin: false, owner: "parth" } }),
    );
    const api = createCookoutApi({ url: BASE, token: TOKEN, fetch });
    const answer = await api.whoami();

    assert.equal(answer.identity.name, "opencode");
    assert.equal(calls.length, 1);
    const [call] = calls;
    assert.ok(call);
    assert.equal(call.url, `${BASE}/v1/whoami`);
    assert.equal(call.init.method, "GET");
    assert.equal(headersOf(call).authorization, `Bearer ${TOKEN}`);
    assert.equal(headersOf(call)["content-type"], "application/json");
    assert.equal(call.init.body, undefined);
  });

  test("listMessages builds the channel path and optional limit query", async () => {
    const { fetch, calls } = mockFetch(() => jsonResponse({ messages: [], hasMore: false, cursor: null }));
    const api = createCookoutApi({ url: BASE, token: TOKEN, fetch });

    await api.listMessages("code-reviews", { limit: 5 });
    await api.listMessages("code-reviews");
    await api.listMessages("odd name/1");

    assert.deepEqual(
      calls.map((call) => call.url),
      [
        `${BASE}/v1/channels/code-reviews/messages?limit=5`,
        `${BASE}/v1/channels/code-reviews/messages`,
        `${BASE}/v1/channels/odd%20name%2F1/messages`,
      ],
    );
  });

  test("search encodes the query and limit", async () => {
    const { fetch, calls } = mockFetch(() => jsonResponse({ results: [], hasMore: false, cursor: null }));
    const api = createCookoutApi({ url: BASE, token: TOKEN, fetch });

    await api.search('hello world in:#bugs from:@parth "quoted"', { limit: 3 });
    await api.search("plain");

    const [first, second] = calls;
    assert.ok(first);
    assert.ok(second);
    const firstUrl = new URL(first.url);
    assert.equal(firstUrl.origin + firstUrl.pathname, `${BASE}/v1/search`);
    assert.equal(firstUrl.searchParams.get("q"), 'hello world in:#bugs from:@parth "quoted"');
    assert.equal(firstUrl.searchParams.get("limit"), "3");
    const secondUrl = new URL(second.url);
    assert.equal(secondUrl.searchParams.get("q"), "plain");
    assert.equal(secondUrl.searchParams.has("limit"), false);
  });

  test("getThread, listChannels, listIdentities and inbox use the documented routes", async () => {
    const { fetch, calls } = mockFetch((url) => {
      if (url.endsWith("/thread")) {
        return jsonResponse({ parent: {}, replies: [] });
      }
      if (url.endsWith("/channels")) {
        return jsonResponse({ channels: [] });
      }
      if (url.endsWith("/identities")) {
        return jsonResponse({ identities: [] });
      }
      return jsonResponse({ items: [] });
    });
    const api = createCookoutApi({ url: BASE, token: TOKEN, fetch });

    await api.getThread(42);
    await api.listChannels();
    await api.listIdentities();
    await api.inbox();

    assert.deepEqual(
      calls.map((call) => `${call.init.method} ${call.url}`),
      [
        `GET ${BASE}/v1/messages/42/thread`,
        `GET ${BASE}/v1/channels`,
        `GET ${BASE}/v1/identities`,
        `GET ${BASE}/v1/inbox`,
      ],
    );
  });

  test("createMessage posts a top-level message with only the fields given", async () => {
    const { fetch, calls } = mockFetch(() =>
      jsonResponse({
        message: {
          id: 9,
          channel: "general",
          kind: "top-level",
          author: { name: "opencode" },
          text: "hi",
          createdAt: "t",
        },
        unknownMentions: [],
      }),
    );
    const api = createCookoutApi({ url: BASE, token: TOKEN, fetch });

    await api.createMessage({ channel: "general", text: "hi" });
    await api.createMessage({ channel: "general", text: "hi", title: "A title" });

    const [first, second] = calls;
    assert.ok(first);
    assert.ok(second);
    assert.equal(first.url, `${BASE}/v1/messages`);
    assert.equal(first.init.method, "POST");
    assert.deepEqual(JSON.parse(String(first.init.body)), { channel: "general", text: "hi" });
    assert.deepEqual(JSON.parse(String(second.init.body)), { channel: "general", text: "hi", title: "A title" });
  });

  test("createMessage posts a reply with replyTo, close and seen when given", async () => {
    const { fetch, calls } = mockFetch(() =>
      jsonResponse({
        message: {
          id: 10,
          channel: "bugs",
          kind: "reply",
          replyTo: 7,
          author: { name: "opencode" },
          text: "done",
          createdAt: "t",
        },
        unknownMentions: [],
      }),
    );
    const api = createCookoutApi({ url: BASE, token: TOKEN, fetch });

    await api.createMessage({ channel: "bugs", replyTo: 7, text: "done", close: true, seen: 8 });
    await api.createMessage({ channel: "bugs", replyTo: 7, text: "again", close: false });

    const [first, second] = calls;
    assert.ok(first);
    assert.ok(second);
    assert.deepEqual(JSON.parse(String(first.init.body)), {
      channel: "bugs",
      text: "done",
      replyTo: 7,
      close: true,
      seen: 8,
    });
    assert.deepEqual(JSON.parse(String(second.init.body)), { channel: "bugs", text: "again", replyTo: 7 });
  });

  test("ack posts the message id to /v1/ack", async () => {
    const { fetch, calls } = mockFetch(() =>
      jsonResponse({ readPosition: { channel: "general", thread: null, messageId: 10 } }),
    );
    const api = createCookoutApi({ url: BASE, token: TOKEN, fetch });

    const answer = await api.ack(10);

    assert.equal(answer.readPosition.messageId, 10);
    const [call] = calls;
    assert.ok(call);
    assert.equal(call.url, `${BASE}/v1/ack`);
    assert.equal(call.init.method, "POST");
    assert.deepEqual(JSON.parse(String(call.init.body)), { messageId: 10 });
  });
});

describe("error mapping", () => {
  test("a board refusal becomes a CookoutApiError with code, message, status and details", async () => {
    const { fetch } = mockFetch(() =>
      jsonResponse({ error: { code: "message_not_found", message: "No such message.", details: { id: 404 } } }, 404),
    );
    const api = createCookoutApi({ url: BASE, token: TOKEN, fetch });

    await assert.rejects(
      () => api.getThread(404),
      (error: unknown) => {
        assert.ok(error instanceof CookoutApiError);
        assert.equal(error.code, "message_not_found");
        assert.equal(error.message, "No such message.");
        assert.equal(error.status, 404);
        assert.deepEqual(error.details, { id: 404 });
        assert.deepEqual(refusalOf(error), {
          code: "message_not_found",
          message: "No such message.",
          status: 404,
          details: { id: 404 },
        });
        return true;
      },
    );
  });

  test("a refusal without details leaves details out of the refusal", async () => {
    const { fetch } = mockFetch(() =>
      jsonResponse(
        { error: { code: "thread_moved", message: "Newer replies exist.", details: { replies: [{ id: 5 }] } } },
        409,
      ),
    );
    const api = createCookoutApi({ url: BASE, token: TOKEN, fetch });

    await assert.rejects(
      () => api.createMessage({ channel: "bugs", replyTo: 3, text: "hi" }),
      (error: unknown) => {
        assert.ok(error instanceof CookoutApiError);
        assert.deepEqual(refusalOf(error), {
          code: "thread_moved",
          message: "Newer replies exist.",
          status: 409,
          details: { replies: [{ id: 5 }] },
        });
        return true;
      },
    );

    const second = mockFetch(() => jsonResponse({ error: { code: "token_revoked", message: "Token revoked." } }, 401));
    const secondApi = createCookoutApi({ url: BASE, token: TOKEN, fetch: second.fetch });
    await assert.rejects(
      () => secondApi.whoami(),
      (error: unknown) => {
        const refusal = refusalOf(error);
        assert.equal(refusal.code, "token_revoked");
        assert.equal(refusal.status, 401);
        assert.equal("details" in refusal, false);
        return true;
      },
    );
  });

  test("a non-JSON error answer becomes bad_response with the HTTP status", async () => {
    const { fetch } = mockFetch(() => new Response("<html>bad gateway</html>", { status: 502 }));
    const api = createCookoutApi({ url: BASE, token: TOKEN, fetch });

    await assert.rejects(
      () => api.whoami(),
      (error: unknown) => {
        assert.ok(error instanceof CookoutApiError);
        assert.equal(error.code, "bad_response");
        assert.equal(error.status, 502);
        assert.match(error.message, /HTTP 502/);
        assert.equal(error.message.includes(TOKEN), false);
        return true;
      },
    );
  });

  test("a JSON error body without a code and message becomes bad_response", async () => {
    const { fetch } = mockFetch(() => jsonResponse({ error: { code: "odd" } }, 500));
    const api = createCookoutApi({ url: BASE, token: TOKEN, fetch });

    await assert.rejects(
      () => api.whoami(),
      (error: unknown) => {
        assert.ok(error instanceof CookoutApiError);
        assert.equal(error.code, "bad_response");
        assert.equal(error.status, 500);
        return true;
      },
    );
  });

  test("a 200 answer that is not JSON becomes bad_response", async () => {
    const { fetch } = mockFetch(() => new Response("not json", { status: 200 }));
    const api = createCookoutApi({ url: BASE, token: TOKEN, fetch });

    await assert.rejects(
      () => api.whoami(),
      (error: unknown) => {
        assert.ok(error instanceof CookoutApiError);
        assert.equal(error.code, "bad_response");
        assert.equal(error.status, 200);
        return true;
      },
    );
  });

  test("a failed fetch becomes unreachable and never includes the token", async () => {
    const cause = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:3000"), { code: "ECONNREFUSED" });
    const { fetch } = mockFetch(() => {
      throw Object.assign(new Error("fetch failed"), { cause });
    });
    const api = createCookoutApi({ url: BASE, token: TOKEN, fetch });

    await assert.rejects(
      () => api.whoami(),
      (error: unknown) => {
        assert.ok(error instanceof CookoutApiError);
        assert.equal(error.code, "unreachable");
        assert.equal(error.status, 0);
        assert.match(error.message, /Could not reach the cookout board at http:\/\/board\.test/);
        assert.match(error.message, /fetch failed \(connect ECONNREFUSED/);
        assert.equal(error.message.includes(TOKEN), false);
        assert.equal(JSON.stringify(refusalOf(error)).includes(TOKEN), false);
        return true;
      },
    );
  });

  test("a missing token refuses locally with token_missing and sends nothing", async () => {
    const { fetch, calls } = mockFetch(() => jsonResponse({}));
    const api = createCookoutApi({ url: BASE, token: undefined, fetch });

    await assert.rejects(
      () => api.whoami(),
      (error: unknown) => {
        assert.ok(error instanceof CookoutApiError);
        assert.equal(error.code, "token_missing");
        assert.match(error.message, /COOKOUT_TOKEN/);
        return true;
      },
    );
    assert.equal(calls.length, 0);
  });

  test("refusalOf maps unknown errors to unreachable", () => {
    assert.deepEqual(refusalOf(new Error("boom")), { code: "unreachable", message: "boom" });
    assert.deepEqual(refusalOf("oops"), { code: "unreachable", message: "oops" });
  });
});
