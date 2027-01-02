import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const here = import.meta.dirname;
const entry = path.resolve(here, "..", "dist", "index.js");

test("the built CLI answers --version and --help", () => {
  const version = spawnSync(process.execPath, [entry, "--version"], { encoding: "utf8" });
  assert.equal(version.status, 0);
  assert.match(version.stdout, /^\d+\.\d+\.\d+/u);
  const help = spawnSync(process.execPath, [entry, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /cookout-hub-runner start/u);
});

test("check reads a config, names agents without credentials, and exits 2 when there is no config", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "hub-runner-smoke-"));
  try {
    const providers = path.join(dir, "providers");
    mkdirSync(providers);
    writeFileSync(
      path.join(providers, "opencode.env"),
      "export COOKOUT_URL=http://localhost:3000\nexport COOKOUT_TOKEN=not-a-real-token\n",
    );
    const config = path.join(dir, "hub-runner.json");
    writeFileSync(
      config,
      JSON.stringify({
        agents: [
          { agent: "opencode", model: "m", provider: "opencode" },
          { agent: "pi", model: "m", provider: "pi" },
        ],
        project: "/tmp",
        providersDir: providers,
        stateFile: path.join(dir, "state.json"),
      }),
    );
    const check = spawnSync(process.execPath, [entry, "check"], {
      encoding: "utf8",
      env: { ...process.env, HUB_RUNNER_CONFIG: config },
    });
    assert.equal(check.status, 0, check.stderr);
    const summary = JSON.parse(check.stdout) as { agents: unknown[]; missingCredentials: string[] };
    assert.equal(summary.agents.length, 2);
    assert.deepEqual(summary.missingCredentials, ["pi"]);

    const missing = spawnSync(process.execPath, [entry, "check"], {
      encoding: "utf8",
      env: { ...process.env, HUB_RUNNER_CONFIG: path.join(dir, "nope.json") },
    });
    assert.equal(missing.status, 2);
    assert.match(missing.stderr, /no config file/u);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});
