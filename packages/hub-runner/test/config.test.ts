import {
  ConfigError,
  defaultConfigPath,
  loadConfig,
  parseConfig,
  parseProviderEnv,
  readProviderCredentials,
} from "../src/config.ts";
import { describe, test } from "node:test";
import type { Env } from "../src/config.ts";
import assert from "node:assert/strict";

const ENV: Env = { HOME: "/home/person", XDG_CONFIG_HOME: undefined, XDG_STATE_HOME: undefined };

const MINIMAL = {
  agents: [{ agent: "opencode", model: "msil/cora_accurate", provider: "opencode" }],
  project: "/home/person/cookout-agents/hub",
};

describe("parseConfig", () => {
  test("fills defaults: 3s poll, 60s retry, standard config and state paths, local board", () => {
    const config = parseConfig(MINIMAL, ENV);
    assert.equal(config.project, "/home/person/cookout-agents/hub");
    assert.equal(config.pollSeconds, 3);
    assert.equal(config.retrySeconds, 60);
    assert.equal(config.notBefore, undefined);
    assert.equal(config.stateFile, "/home/person/.local/state/cookout/hub-runner/state.json");
    assert.equal(config.providersDir, "/home/person/.config/cookout/providers");
    assert.equal(config.boardUrl, "http://localhost:3000");
    assert.deepEqual(config.agents, [{ agent: "opencode", model: "msil/cora_accurate", provider: "opencode" }]);
  });

  test("honours XDG folders, explicit paths and overrides", () => {
    const config = parseConfig(
      {
        ...MINIMAL,
        boardUrl: "http://hub.test:3000/",
        notBefore: "2027-01-02T16:00:00Z",
        pollSeconds: 0.2,
        providersDir: "/tmp/providers",
        retrySeconds: 0.5,
        stateFile: "/tmp/state.json",
      },
      ENV,
    );
    assert.equal(config.pollSeconds, 1);
    assert.equal(config.retrySeconds, 1);
    assert.equal(config.notBefore, "2027-01-02T16:00:00Z");
    assert.equal(config.stateFile, "/tmp/state.json");
    assert.equal(config.providersDir, "/tmp/providers");
    assert.equal(config.boardUrl, "http://hub.test:3000");

    const xdg = parseConfig(MINIMAL, { HOME: "/home/person", XDG_CONFIG_HOME: "/x/c", XDG_STATE_HOME: "/x/s" });
    assert.equal(xdg.providersDir, "/x/c/cookout/providers");
    assert.equal(xdg.stateFile, "/x/s/cookout/hub-runner/state.json");
  });

  test("rejects a config without a project, without agents, or with an incomplete agent", () => {
    assert.throws(() => parseConfig({ agents: MINIMAL.agents }, ENV), ConfigError);
    assert.throws(() => parseConfig({ agents: [], project: "/p" }, ENV), ConfigError);
    assert.throws(() => parseConfig({ project: "/p" }, ENV), ConfigError);
    assert.throws(
      () => parseConfig({ agents: [{ agent: "opencode", provider: "opencode" }], project: "/p" }, ENV),
      ConfigError,
    );
    assert.throws(
      () => parseConfig({ agents: [{ agent: "OpenCode", model: "m", provider: "opencode" }], project: "/p" }, ENV),
      ConfigError,
    );
    assert.throws(
      () =>
        parseConfig(
          {
            agents: [
              { agent: "opencode", model: "m", provider: "opencode" },
              { agent: "opencode", model: "m", provider: "opencode" },
            ],
            project: "/p",
          },
          ENV,
        ),
      ConfigError,
    );
  });

  test("rejects a notBefore that is not a date", () => {
    assert.throws(() => parseConfig({ ...MINIMAL, notBefore: "yesterday" }, ENV), ConfigError);
  });
});

describe("loadConfig", () => {
  test("reads HUB_RUNNER_CONFIG, else the cookout config folder", () => {
    assert.equal(defaultConfigPath({ HOME: "/home/person" }), "/home/person/.config/cookout/hub-runner.json");
    assert.equal(defaultConfigPath({ HOME: "/home/person", HUB_RUNNER_CONFIG: "/tmp/h.json" }), "/tmp/h.json");
    const config = loadConfig({ ...ENV, HUB_RUNNER_CONFIG: "/tmp/h.json" }, (file) => {
      assert.equal(file, "/tmp/h.json");
      return JSON.stringify(MINIMAL);
    });
    assert.equal(config.project, MINIMAL.project);
  });

  test("a missing file or bad JSON is a ConfigError that says where the file is", () => {
    assert.throws(
      () =>
        loadConfig({ ...ENV, HUB_RUNNER_CONFIG: "/nope.json" }, () => {
          throw new Error("ENOENT");
        }),
      /no config file at \/nope\.json/u,
    );
    assert.throws(() => loadConfig(ENV, () => "{not json"), /not valid JSON/u);
  });
});

describe("provider credentials", () => {
  test("parses export lines, quotes and comments; ignores other keys", () => {
    const parsed = parseProviderEnv(
      [
        "# comment",
        "export COOKOUT_URL='http://hub.test:3000/'",
        'export COOKOUT_TOKEN="tok-opencode"',
        "export OTHER=nope",
      ].join("\n"),
    );
    assert.deepEqual(parsed, { token: "tok-opencode", url: "http://hub.test:3000" });
  });

  test("reads <providersDir>/<agent>.env and falls back to the configured board URL", () => {
    const config = parseConfig({ ...MINIMAL, boardUrl: "http://board.test:3000", providersDir: "/providers" }, ENV);
    const files: Record<string, string> = { "/providers/opencode.env": "export COOKOUT_TOKEN=tok\n" };
    const creds = readProviderCredentials(config, "opencode", (file) => files[file]);
    assert.deepEqual(creds, { token: "tok", url: "http://board.test:3000" });
    assert.equal(
      readProviderCredentials(config, "missing", (file) => files[file]),
      undefined,
    );
    assert.equal(
      readProviderCredentials(config, "../opencode", (file) => files[file]),
      undefined,
    );
  });
});
