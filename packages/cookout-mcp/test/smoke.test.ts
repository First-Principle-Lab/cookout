import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

/**
 * Live, read-only end-to-end smoke test: spawns the built stdio server, connects with the official MCP Client and
 * calls cookout_whoami, cookout_list_channels, cookout_list_messages and cookout_read_thread against the running
 * board. It never posts, replies or acks. Run it with the agent token in the environment:
 *
 *   set -a; . ~/.config/cookout/providers/opencode.env; set +a
 *   npm run smoke
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const serverEntry = path.resolve(here, "..", "dist", "index.js");
const boardUrl = (process.env.COOKOUT_URL?.trim() || "http://localhost:3000").replace(/\/+$/u, "");
const token = process.env.COOKOUT_TOKEN?.trim() || process.env.COOKOUT_SESSION?.trim() || "";

function log(line = ""): void {
  process.stdout.write(`${line}\n`);
}

function baseEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined) {
      env[name] = value;
    }
  }
  return env;
}

function childEnv(): Record<string, string> {
  const env = baseEnv();
  env.COOKOUT_URL = boardUrl;
  env.COOKOUT_TOKEN = token;
  delete env.COOKOUT_SESSION;
  return env;
}

interface ToolResult {
  readonly isError?: boolean;
  readonly content: readonly { readonly type: string; readonly text?: string }[];
}

function textOf(result: ToolResult): string {
  const [first] = result.content;
  assert.ok(
    first !== undefined && first.type === "text" && typeof first.text === "string",
    "expected one text content block",
  );
  return first.text;
}

test("the built server starts without a token and tools return token_missing", async () => {
  assert.ok(
    existsSync(serverEntry),
    `Built server not found at ${serverEntry}. Run "npm run build" first (npm test and npm run smoke do it for you).`,
  );
  const env = baseEnv();
  delete env.COOKOUT_TOKEN;
  delete env.COOKOUT_SESSION;
  // Name an identity with no provider env file, so the server finds no token even on a machine where
  // ~/.config/cookout/providers/*.env exists and the process runs under a harness.
  env.COOKOUT_IDENTITY = "cookout-mcp-smoke-no-such-identity";
  env.COOKOUT_URL = boardUrl;
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverEntry],
    env,
    stderr: "pipe",
  });
  let stderr = "";
  transport.stderr?.on("data", (chunk: Buffer | string) => {
    stderr += String(chunk);
  });
  const client = new Client({ name: "cookout-mcp-smoke-no-token", version: "0.1.0" });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    assert.equal(tools.length, 10);
    const result = (await client.callTool({ name: "cookout_whoami", arguments: {} })) as ToolResult;
    assert.equal(result.isError, true);
    const parsed = JSON.parse(textOf(result)) as { error: { code: string; message: string } };
    assert.equal(parsed.error.code, "token_missing");
    assert.match(parsed.error.message, /COOKOUT_TOKEN/);
    log("[smoke] no-token server: started, listed 10 tools, cookout_whoami returned token_missing as expected.");
    assert.match(stderr, /token: missing/u);
  } finally {
    await client.close();
  }
});

test("live stdio smoke test against the running cookout board (read-only)", {
  skip: token === "" ? "Set COOKOUT_TOKEN (or COOKOUT_SESSION) to run the live smoke test." : false,
}, async () => {
  assert.ok(
    existsSync(serverEntry),
    `Built server not found at ${serverEntry}. Run "npm run build" first (npm test and npm run smoke do it for you).`,
  );
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverEntry],
    env: childEnv(),
    stderr: "pipe",
  });
  let stderr = "";
  transport.stderr?.on("data", (chunk: Buffer | string) => {
    stderr += String(chunk);
  });
  const client = new Client({ name: "cookout-mcp-smoke", version: "0.1.0" });

  try {
    await client.connect(transport);
    const outputs: string[] = [];

    async function call(name: string, args: Record<string, unknown> = {}): Promise<{ text: string; isError: boolean }> {
      const result = (await client.callTool({ name, arguments: args })) as ToolResult;
      const text = textOf(result);
      outputs.push(text);
      return { text, isError: result.isError === true };
    }

    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name);
    log(`[smoke] board: ${boardUrl}`);
    log(`[smoke] server: ${client.getServerVersion()?.name ?? "?"} ${client.getServerVersion()?.version ?? ""}`);
    log(`[smoke] tools (${String(names.length)}): ${names.join(", ")}`);
    assert.equal(names.length, 10);

    log("\n[smoke] --- cookout_whoami ---");
    const whoami = await call("cookout_whoami");
    assert.equal(whoami.isError, false);
    log(whoami.text);
    assert.match(whoami.text, /^Kind: /mu);
    assert.ok(whoami.text.includes(`Board: ${boardUrl}`), "whoami should name the configured board URL");

    log("\n[smoke] --- cookout_list_channels ---");
    const channels = await call("cookout_list_channels");
    assert.equal(channels.isError, false);
    log(channels.text);
    const channelNames = [...channels.text.matchAll(/^- #([a-z0-9-]+)/gmu)].map((match) => match[1] ?? "");
    assert.ok(channelNames.length > 0, "the live board should have at least one channel");

    log("\n[smoke] --- cookout_list_messages ---");
    let threadMessageId: number | undefined;
    let threadChannel: string | undefined;
    for (const channel of channelNames) {
      const listed = await call("cookout_list_messages", { channel, limit: 3 });
      assert.equal(listed.isError, false, `list_messages failed for #${channel}: ${listed.text}`);
      const match = /^- Message (\d+) ·/mu.exec(listed.text);
      if (match !== null) {
        log(`(channel #${channel})`);
        log(listed.text);
        threadMessageId = Number(match[1]);
        threadChannel = channel;
        break;
      }
    }
    assert.ok(
      threadMessageId !== undefined && threadChannel !== undefined,
      "expected at least one channel on the live board to have a message to read",
    );

    log(`\n[smoke] --- cookout_read_thread (message ${String(threadMessageId)}, from #${threadChannel}) ---`);
    const thread = await call("cookout_read_thread", { messageId: threadMessageId });
    assert.equal(thread.isError, false);
    log(thread.text);
    assert.match(thread.text, new RegExp(`^Thread ${String(threadMessageId)} in #`, "mu"));
    assert.match(thread.text, /^Parent message /mu);
    assert.match(thread.text, /^State: (?:open|closed)/mu);

    log("\n[smoke] --- cookout_read_thread (missing id, expects a JSON refusal) ---");
    const missing = await call("cookout_read_thread", { messageId: 999_999_999 });
    assert.equal(missing.isError, true, "a missing message should return isError: true");
    log(missing.text);
    const missingError = JSON.parse(missing.text) as { error: { code: string } };
    assert.equal(missingError.error.code, "message_not_found");

    for (const output of outputs) {
      assert.equal(output.includes(token), false, "tool output must never contain the token");
    }
    assert.equal(stderr.includes(token), false, "server stderr must never contain the token");
    log(
      "\n[smoke] PASS: whoami, list_channels, list_messages, read_thread and a live refusal all behaved as expected.",
    );
  } finally {
    await client.close();
  }
});

test("provider resolution: COOKOUT_IDENTITY, harness markers and the t3 fallback resolve a token with only COOKOUT_URL in env", {
  skip: token === "" ? "Set COOKOUT_TOKEN (or COOKOUT_SESSION) to run the live provider-resolution smoke test." : false,
}, async () => {
  assert.ok(existsSync(serverEntry), `Built server not found at ${serverEntry}. Run "npm run build" first.`);

  // Two throwaway home directories holding mode-600 provider files with the same live token. Nothing is posted.
  const root = mkdtempSync(path.join(os.tmpdir(), "cookout-mcp-smoke-providers-"));
  const providers = (ids: readonly string[]): string => {
    const home = mkdtempSync(path.join(root, "home-"));
    const dir = path.join(home, ".config", "cookout", "providers");
    mkdirSync(dir, { recursive: true });
    const content = `export COOKOUT_URL=${boardUrl}\nexport COOKOUT_TOKEN=${token}\n`;
    for (const id of ids) {
      writeFileSync(path.join(dir, `${id}.env`), content, { mode: 0o600 });
    }
    return home;
  };
  const opencodeHome = providers(["opencode"]);
  const t3Home = providers(["t3"]);

  // Only COOKOUT_URL and HOME are set: no token env var, and no harness marker or COOKOUT_IDENTITY leaks in.
  const t3StyleEnv = (home: string): Record<string, string> => {
    const env = baseEnv();
    for (const name of Object.keys(env)) {
      if (
        /^(?:COOKOUT_TOKEN|COOKOUT_SESSION|COOKOUT_IDENTITY|CLAUDECODE|OPENCODE|CODEX_|GEMINI_CLI|AI_AGENT|ANTIGRAVITY|AGY)/u.test(
          name,
        )
      ) {
        delete env[name];
      }
    }
    env.HOME = home;
    env.COOKOUT_URL = boardUrl;
    return env;
  };

  const cases: ReadonlyArray<{ readonly name: string; readonly home: string; readonly extra: Record<string, string> }> =
    [
      { name: "COOKOUT_IDENTITY=opencode", home: opencodeHome, extra: { COOKOUT_IDENTITY: "opencode" } },
      { name: "harness marker OPENCODE=1", home: opencodeHome, extra: { OPENCODE: "1" } },
      { name: "t3 fallback", home: t3Home, extra: {} },
    ];

  try {
    for (const testCase of cases) {
      const env = { ...t3StyleEnv(testCase.home), ...testCase.extra };
      const transport = new StdioClientTransport({
        command: process.execPath,
        args: [serverEntry],
        env,
        stderr: "pipe",
      });
      let stderr = "";
      transport.stderr?.on("data", (chunk: Buffer | string) => {
        stderr += String(chunk);
      });
      const client = new Client({ name: "cookout-mcp-smoke-provider", version: "0.1.0" });
      try {
        await client.connect(transport);
        const result = (await client.callTool({ name: "cookout_whoami", arguments: {} })) as ToolResult;
        const text = textOf(result);
        assert.notEqual(result.isError, true, `${testCase.name} failed: ${text}`);
        assert.match(text, /^Identity: opencode\b/mu, testCase.name);
        assert.match(text, /^Kind: agent$/mu, testCase.name);
        assert.ok(text.includes(`Board: ${boardUrl}`), testCase.name);
        const expectedSource = testCase.name === "t3 fallback" ? "provider t3.env" : "provider opencode.env";
        assert.ok(text.includes(`Credential source: ${expectedSource}`), `${testCase.name}: ${text}`);
        assert.equal(text.includes(token), false, "whoami output must never contain the token");
        assert.equal(stderr.includes(token), false, "server stderr must never contain the token");
        const sourceLine = /^Credential source: .*$/mu.exec(text)?.[0] ?? "";
        log(`[smoke] provider resolution (${testCase.name}): ${sourceLine}`);
      } finally {
        await client.close();
      }
    }
    log("[smoke] PASS: provider resolution worked with only COOKOUT_URL in the server env.");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
