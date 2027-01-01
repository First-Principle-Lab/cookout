import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";
import {
  detectIdentityFromProcess,
  identityForAiAgent,
  identityFromEnvMarkers,
  identityOfProcess,
  missingTokenMessage,
  parseProviderEnv,
  readConfig,
  type ConfigDeps,
} from "../src/config.ts";

const tempRoots: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "cookout-mcp-config-"));
  tempRoots.push(dir);
  return dir;
}

after(() => {
  for (const dir of tempRoots) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function providerFiles(files: Record<string, string>): string {
  const dir = tempDir();
  for (const [identity, content] of Object.entries(files)) {
    writeFileSync(path.join(dir, `${identity}.env`), content, { mode: 0o600 });
  }
  return dir;
}

function fixtureToken(identity: string): string {
  return `fixture-token-${identity}`;
}

function providerFileContent(identity: string, url = `http://${identity}.provider.test:3000/`): string {
  return `# cookout provider for ${identity}\nexport COOKOUT_URL=${url}\nexport COOKOUT_TOKEN=${fixtureToken(identity)}\n`;
}

interface FakeProcess {
  readonly pid: number;
  readonly comm?: string;
  readonly cmdline?: string;
  readonly ppid: number;
}

function fakeProc(processes: readonly FakeProcess[]): string {
  const root = tempDir();
  for (const proc of processes) {
    const dir = path.join(root, String(proc.pid));
    mkdirSync(dir, { recursive: true });
    if (proc.comm !== undefined) {
      writeFileSync(path.join(dir, "comm"), `${proc.comm}\n`);
    }
    if (proc.cmdline !== undefined) {
      writeFileSync(path.join(dir, "cmdline"), proc.cmdline.replaceAll(" ", "\0") + "\0");
    }
    writeFileSync(path.join(dir, "status"), `Name:\t${proc.comm ?? "proc"}\nPPid:\t${String(proc.ppid)}\n`);
  }
  return root;
}

function noDetection(): ConfigDeps["detectFromProcess"] {
  return () => undefined;
}

describe("parseProviderEnv", () => {
  test("returns only url and token, normalized, and never executes values", () => {
    assert.deepEqual(
      parseProviderEnv(
        [
          "\uFEFF# a comment",
          "  export COOKOUT_URL=http://board.test:3000/  ",
          "COOKOUT_TOKEN=$(touch /tmp/should-not-run) # trailing comment",
          "export OTHER=ignored",
          "not a line",
          "=value",
          "1BAD=value",
        ].join("\r\n"),
      ),
      { url: "http://board.test:3000", token: "$(touch /tmp/should-not-run)" },
    );
  });

  test("handles quotes and empty or missing values", () => {
    assert.deepEqual(parseProviderEnv("export COOKOUT_TOKEN='single'\nexport COOKOUT_URL=\"http://a.test/\" # c\n"), {
      url: "http://a.test",
      token: "single",
    });
    assert.deepEqual(parseProviderEnv(""), {});
    assert.deepEqual(parseProviderEnv("export COOKOUT_TOKEN=\nexport COOKOUT_URL=\n"), {});
    assert.deepEqual(parseProviderEnv("export COOKOUT_TOKEN=first\nexport COOKOUT_TOKEN=second\n"), {
      token: "second",
    });
  });
});

describe("credential resolution order", () => {
  test("COOKOUT_TOKEN wins, then COOKOUT_SESSION, and neither reads provider files", () => {
    let reads = 0;
    const deps: ConfigDeps = {
      providersDir: "/providers",
      readFile: () => {
        reads += 1;
        return providerFileContent("opencode");
      },
      detectFromProcess: () => "claude",
    };
    assert.deepEqual(
      readConfig({ COOKOUT_TOKEN: "env-token", COOKOUT_SESSION: "session-token", COOKOUT_IDENTITY: "opencode" }, deps),
      {
        url: "http://localhost:3000",
        token: "env-token",
        tokenSource: "env",
      },
    );
    assert.deepEqual(readConfig({ COOKOUT_SESSION: "session-token", OPENCODE: "1" }, deps), {
      url: "http://localhost:3000",
      token: "session-token",
      tokenSource: "env",
    });
    assert.equal(reads, 0);
  });

  test("env COOKOUT_URL wins over the provider file's URL and is trimmed", () => {
    const providersDir = providerFiles({ opencode: providerFileContent("opencode") });
    assert.deepEqual(
      readConfig({ COOKOUT_IDENTITY: "opencode", COOKOUT_URL: "  http://env-url.test:4000///  " }, { providersDir }),
      {
        url: "http://env-url.test:4000",
        token: fixtureToken("opencode"),
        identity: "opencode",
        tokenSource: "provider-env",
      },
    );
    const fromFile = readConfig({ COOKOUT_IDENTITY: "opencode" }, { providersDir });
    assert.equal(fromFile.url, "http://opencode.provider.test:3000");
  });

  test("COOKOUT_IDENTITY is trimmed and lowercased before naming the provider file", () => {
    const providersDir = providerFiles({ opencode: providerFileContent("opencode") });
    const config = readConfig({ COOKOUT_IDENTITY: "  OpenCode " }, { providersDir });
    assert.equal(config.token, fixtureToken("opencode"));
    assert.equal(config.identity, "opencode");
  });

  test("COOKOUT_IDENTITY is authoritative: a missing or tokenless file resolves nothing, even with markers or t3", () => {
    const providersDir = providerFiles({
      opencode: providerFileContent("opencode"),
      t3: providerFileContent("t3"),
      empty: "# no token here\nexport COOKOUT_URL=http://empty.test:3000\n",
    });
    const deps: ConfigDeps = { providersDir, detectFromProcess: () => "antigravity" };

    for (const identity of ["missing", "empty"]) {
      const config = readConfig({ COOKOUT_IDENTITY: identity, OPENCODE: "1", CLAUDECODE: "1" }, deps);
      assert.equal(config.token, undefined, `identity ${identity} should not fall through`);
      assert.equal(config.tokenSource, "none");
      assert.equal(config.identity, undefined);
    }
  });

  test("an invalid COOKOUT_IDENTITY never reads outside the providers directory", () => {
    const readFiles: string[] = [];
    const deps: ConfigDeps = {
      providersDir: "/providers",
      readFile: (file) => {
        readFiles.push(file);
        return providerFileContent("opencode");
      },
      detectFromProcess: () => "claude",
    };
    for (const identity of ["../opencode", "a/b", "..", ".hidden", "with space", "x".repeat(80)]) {
      const config = readConfig({ COOKOUT_IDENTITY: identity }, deps);
      assert.equal(config.token, undefined);
      assert.equal(config.tokenSource, "none");
    }
    assert.deepEqual(readFiles, []);
  });

  test("a provider file without a token leaves the token undefined and falls through to no one", () => {
    const config = readConfig(
      { COOKOUT_IDENTITY: "opencode" },
      { providersDir: "/providers", readFile: () => "export COOKOUT_URL=http://only-url.test:3000\n" },
    );
    assert.equal(config.token, undefined);
    assert.equal(config.tokenSource, "none");
  });

  test("COOKOUT_SESSION is read when COOKOUT_TOKEN is blank", () => {
    const config = readConfig({ COOKOUT_TOKEN: "   ", COOKOUT_SESSION: " session-token " }, { providersDir: null });
    assert.deepEqual(config, { url: "http://localhost:3000", token: "session-token", tokenSource: "env" });
  });
});

describe("harness detection from environment markers", () => {
  const providersDirForAll = (): string =>
    providerFiles(
      Object.fromEntries(
        ["claude", "opencode", "codex", "antigravity", "pi", "goose", "omypi", "t3"].map((identity) => [
          identity,
          providerFileContent(identity),
        ]),
      ),
    );

  test("maps each listed marker to its provider identity", () => {
    const providersDir = providersDirForAll();
    const cases: ReadonlyArray<readonly [Record<string, string>, string]> = [
      [{ CLAUDECODE: "1" }, "claude"],
      [{ OPENCODE: "1" }, "opencode"],
      [{ CODEX_THREAD_ID: "thread-1" }, "codex"],
      [{ CODEX_CI: "1" }, "codex"],
      [{ CODEX_HOME: "/tmp/codex-home" }, "codex"],
      [{ GEMINI_CLI: "1" }, "antigravity"],
      [{ ANTIGRAVITY_SESSION: "abc" }, "antigravity"],
      [{ AGY_SESSION: "abc" }, "antigravity"],
      [{ AI_AGENT: "opencode" }, "opencode"],
      [{ AI_AGENT: "claude-code" }, "claude"],
    ];
    for (const [env, identity] of cases) {
      const config = readConfig(env, { providersDir, detectFromProcess: noDetection() });
      assert.equal(config.token, fixtureToken(identity), JSON.stringify(env));
      assert.equal(config.identity, identity, JSON.stringify(env));
      assert.equal(config.tokenSource, "provider-env");
      assert.equal(config.url, `http://${identity}.provider.test:3000`);
    }
  });

  test("follows the documented priority when several markers are set", () => {
    assert.equal(identityFromEnvMarkers({ CLAUDECODE: "1", OPENCODE: "1", CODEX_CI: "1", GEMINI_CLI: "1" }), "claude");
    assert.equal(identityFromEnvMarkers({ OPENCODE: "1", CODEX_CI: "1", ANTIGRAVITY_X: "1" }), "opencode");
    assert.equal(identityFromEnvMarkers({ CODEX_CI: "1", GEMINI_CLI: "1" }), "codex");
    assert.equal(identityFromEnvMarkers({ GEMINI_CLI: "1", AGY_HOME: "/x" }), "antigravity");
  });

  test("ignores blank markers and non-1 CLAUDECODE/OPENCODE values", () => {
    assert.equal(
      identityFromEnvMarkers({ CLAUDECODE: "0", OPENCODE: "true", CODEX_CI: "", CODEX_HOME: "  " }),
      undefined,
    );
    assert.equal(identityFromEnvMarkers({ ANTIGRAVITY_SESSION: "", AGY_HOME: " " }), undefined);
    assert.equal(identityFromEnvMarkers({ AI_AGENT: "unknown-tool" }), undefined);
  });

  test("identityForAiAgent maps known AI_AGENT names only", () => {
    assert.equal(identityForAiAgent("opencode"), "opencode");
    assert.equal(identityForAiAgent("claude-code"), "claude");
    assert.equal(identityForAiAgent("codex-cli"), "codex");
    assert.equal(identityForAiAgent("gemini-cli"), "antigravity");
    assert.equal(identityForAiAgent("goose"), "goose");
    assert.equal(identityForAiAgent("oh-my-pi"), "omypi");
    assert.equal(identityForAiAgent("something-else"), undefined);
    assert.equal(identityForAiAgent(undefined), undefined);
  });

  test("a marker beats process ancestry, and a detected identity without a provider file falls back to t3", () => {
    const providersDir = providerFiles({
      opencode: providerFileContent("opencode"),
      t3: providerFileContent("t3"),
    });
    const fromMarker = readConfig({ OPENCODE: "1" }, { providersDir, detectFromProcess: () => "claude" });
    assert.equal(fromMarker.identity, "opencode");

    const toT3 = readConfig({ CLAUDECODE: "1" }, { providersDir, detectFromProcess: () => "opencode" });
    assert.equal(toT3.identity, "t3");
    assert.equal(toT3.token, fixtureToken("t3"));
    assert.equal(toT3.tokenSource, "provider-env");
  });
});

describe("harness detection from process ancestry", () => {
  test("maps process names and command lines to provider identities", () => {
    const cases: ReadonlyArray<readonly [string, string, string | undefined]> = [
      ["claude", "/usr/bin/claude --print", "claude"],
      ["node", "/usr/bin/node /usr/lib/opencode/opencode serve", "opencode"],
      ["opencode-pty", "/home/u/.cache/opencode/bin/opencode-pty daemon", "opencode"],
      ["codex", "/home/x/.codex/bin/codex exec", "codex"],
      ["agy", "/home/x/.local/bin/agy -p hi", "antigravity"],
      ["antigravity", "/opt/antigravity/bin/antigravity", "antigravity"],
      ["goose", "goose acp", "goose"],
      ["omp", "/mise/omp --mode acp", "omypi"],
      ["omypi", "omypi run", "omypi"],
      ["oh-my-pi", "/opt/oh-my-pi/bin/oh-my-pi", "omypi"],
      ["pi", "/home/x/pi/agent/bin/pi", "pi"],
      ["bash", "/usr/bin/bash", undefined],
      ["t3code", "/tmp/.mount/t3code --require app.asar", undefined],
      ["node", "/usr/bin/node /home/u/mcp/dist/index.js", undefined],
    ];
    for (const [comm, cmdline, identity] of cases) {
      assert.equal(identityOfProcess(comm, cmdline), identity, `${comm}: ${cmdline}`);
    }
  });

  test("walks parent processes from a fake /proc tree and stops at the first matching ancestor", () => {
    const procRoot = fakeProc([
      { pid: 500, comm: "node", cmdline: "node /home/u/cookout-mcp/dist/index.js", ppid: 400 },
      { pid: 400, comm: "bash", cmdline: "bash -c npm test", ppid: 300 },
      { pid: 300, comm: "opencode-pty", cmdline: "opencode-pty daemon", ppid: 200 },
      { pid: 200, comm: "opencode", cmdline: "/usr/lib/opencode/opencode serve", ppid: 100 },
      { pid: 100, comm: "claude", cmdline: "/usr/bin/claude", ppid: 1 },
      { pid: 1, comm: "systemd", cmdline: "/sbin/init", ppid: 0 },
    ]);
    assert.equal(detectIdentityFromProcess({ procRoot, selfPid: 500 }), "opencode");

    const agyProcRoot = fakeProc([
      { pid: 700, comm: "node", cmdline: "node /home/u/cookout-mcp/dist/index.js", ppid: 600 },
      { pid: 600, comm: "agy", cmdline: "/home/u/.local/bin/agy -p hi", ppid: 1 },
    ]);
    const providersDir = providerFiles({
      antigravity: providerFileContent("antigravity"),
      t3: providerFileContent("t3"),
    });
    const viaProc = readConfig(
      {},
      { providersDir, detectFromProcess: () => detectIdentityFromProcess({ procRoot: agyProcRoot, selfPid: 700 }) },
    );
    assert.equal(viaProc.identity, "antigravity");
    assert.equal(viaProc.token, fixtureToken("antigravity"));
    assert.equal(viaProc.url, "http://antigravity.provider.test:3000");

    // A detected harness whose provider file has no token falls back to t3.
    const toT3 = readConfig(
      {},
      { providersDir, detectFromProcess: () => detectIdentityFromProcess({ procRoot, selfPid: 500 }) },
    );
    assert.equal(toT3.identity, "t3");
  });

  test("matches a harness launched as a script through node or bun via argv[1]", () => {
    const procRoot = fakeProc([
      { pid: 20, comm: "node", cmdline: "/usr/bin/node /home/u/cookout-mcp/dist/index.js", ppid: 10 },
      { pid: 10, comm: "bun", cmdline: "/usr/local/bin/bun /opt/antigravity/bin/antigravity serve", ppid: 1 },
    ]);
    assert.equal(detectIdentityFromProcess({ procRoot, selfPid: 20 }), "antigravity");
  });

  test("walks up six parents and no further", () => {
    const chain = (levelsUp: number): string => {
      const processes: FakeProcess[] = [];
      const self = 1000;
      for (let level = 0; level <= levelsUp + 1; level += 1) {
        const pid = self - level;
        const harness = level === levelsUp;
        processes.push({
          pid,
          comm: harness ? "claude" : "node",
          cmdline: harness ? "/usr/bin/claude" : "node script.js",
          ppid: level === levelsUp + 1 ? 1 : pid - 1,
        });
      }
      processes.push({ pid: 1, comm: "systemd", cmdline: "/sbin/init", ppid: 0 });
      return fakeProc(processes);
    };

    assert.equal(detectIdentityFromProcess({ procRoot: chain(6), selfPid: 1000 }), "claude");
    assert.equal(detectIdentityFromProcess({ procRoot: chain(7), selfPid: 1000 }), undefined);
  });

  test("survives cycles, missing /proc trees and broken files without throwing", () => {
    const cycle = fakeProc([
      { pid: 11, comm: "node", cmdline: "node a.js", ppid: 12 },
      { pid: 12, comm: "node", cmdline: "node b.js", ppid: 11 },
    ]);
    assert.equal(detectIdentityFromProcess({ procRoot: cycle, selfPid: 11 }), undefined);
    assert.equal(detectIdentityFromProcess({ procRoot: path.join(tempDir(), "no-such-proc"), selfPid: 1 }), undefined);

    const broken = tempDir();
    mkdirSync(path.join(broken, "7"));
    writeFileSync(path.join(broken, "7", "comm"), "node\n");
    writeFileSync(path.join(broken, "7", "status"), "no ppid line here\n");
    assert.equal(detectIdentityFromProcess({ procRoot: broken, selfPid: 7 }), undefined);
  });

  test("falls back to t3 only when the file exists, using its URL unless COOKOUT_URL is set", () => {
    const procRoot = fakeProc([{ pid: 2, comm: "node", cmdline: "node index.js", ppid: 1 }]);
    const providersDir = providerFiles({ t3: providerFileContent("t3") });
    const config = readConfig(
      {},
      { providersDir, detectFromProcess: () => detectIdentityFromProcess({ procRoot, selfPid: 2 }) },
    );
    assert.deepEqual(config, {
      url: "http://t3.provider.test:3000",
      token: fixtureToken("t3"),
      identity: "t3",
      tokenSource: "provider-env",
    });

    const withEnvUrl = readConfig(
      { COOKOUT_URL: "http://env.test:3000" },
      { providersDir, detectFromProcess: noDetection() },
    );
    assert.equal(withEnvUrl.url, "http://env.test:3000");
    assert.equal(withEnvUrl.identity, "t3");

    const noT3 = readConfig(
      {},
      { providersDir: providerFiles({ opencode: providerFileContent("opencode") }), detectFromProcess: noDetection() },
    );
    assert.deepEqual(noT3, { url: "http://localhost:3000", token: undefined, tokenSource: "none" });
  });

  test("reads real mode-600 provider files from disk with the default reader", () => {
    const providersDir = providerFiles({ opencode: providerFileContent("opencode") });
    const config = readConfig({ COOKOUT_IDENTITY: "opencode" }, { providersDir });
    assert.equal(config.token, fixtureToken("opencode"));
    assert.equal(config.tokenSource, "provider-env");

    const missing = readConfig({ COOKOUT_IDENTITY: "opencode" }, { providersDir: path.join(tempDir(), "absent") });
    assert.deepEqual(missing, { url: "http://localhost:3000", token: undefined, tokenSource: "none" });
  });
});

describe("missing credential message", () => {
  test("asks for COOKOUT_TOKEN or COOKOUT_IDENTITY and names the provider files", () => {
    const message = missingTokenMessage();
    assert.match(message, /COOKOUT_TOKEN/);
    assert.match(message, /COOKOUT_IDENTITY/);
    assert.match(message, /providers/);
    assert.match(message, /t3\.env/);
  });

  test("resolving with no credential anywhere never leaks fixture tokens", () => {
    const providersDir = providerFiles({
      opencode: providerFileContent("opencode"),
      claude: providerFileContent("claude"),
    });
    const config = readConfig({}, { providersDir, detectFromProcess: noDetection() });
    assert.equal(config.token, undefined);
    const serialized = JSON.stringify({ config, message: missingTokenMessage() });
    assert.equal(serialized.includes(fixtureToken("opencode")), false);
    assert.equal(serialized.includes(fixtureToken("claude")), false);
  });
});
