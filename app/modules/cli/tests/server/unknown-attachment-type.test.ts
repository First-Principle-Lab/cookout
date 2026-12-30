import type { CliResult, CommandLineNeeds, FixedAnswer } from "../../../testing/server.ts";
import { Effect, Schema } from "effect";
import { commandLineServices, runCookout, serverAnsweringPaths } from "../../../testing/server.ts";
import { expect, it } from "@effect/vitest";

const BOOT = "2026-01-01T00:00:00.000Z";
const EXIT_REFUSED = 1;
const EXIT_SUCCESS = 0;
const ONE_AT_A_TIME = { concurrency: 1 } as const;
const EMPTY_INBOX = {
  agentJoinRequests: [],
  alerts: [],
  deactivatedQuietAgents: [],
  deactivationOffers: [],
  items: [],
  nudges: [],
};

function messageWith(contentType: unknown): unknown {
  return {
    attachments: [{ contentType, id: "attachment-1", image: false, name: "paper.pdf", size: 9 }],
    author: { name: "ann" },
    channel: "grill",
    createdAt: BOOT,
    id: 1,
    kind: "top-level",
    latestReplyAt: null,
    latestReplyId: null,
    mentions: ["bob"],
    repliers: [],
    replyCount: 0,
    text: "@bob read this",
  };
}

function itemOf(message: unknown): unknown {
  return { channel: { createdAt: BOOT, name: "grill" }, message, parent: message, reasons: ["mention"] };
}

function toJson(event: unknown): Effect.Effect<string> {
  return Effect.orDie(Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(event));
}

function streamed(message: unknown): Effect.Effect<FixedAnswer> {
  return Effect.gen(function* inboxItemStream() {
    const connected = yield* toJson({ latestMessageId: null, type: "connected" });
    const item = yield* toJson({ item: itemOf(message), type: "inbox-item" });
    return {
      headers: { "content-type": "text/event-stream" },
      text: `event: connected\ndata: ${connected}\n\nevent: inbox-item\nid: 1\ndata: ${item}\n\n`,
    };
  });
}

function ran(
  args: readonly string[],
  answers: Readonly<Record<string, FixedAnswer>>,
): Effect.Effect<CliResult, never, CommandLineNeeds> {
  return Effect.scoped(
    Effect.flatMap(serverAnsweringPaths(answers), (url) =>
      runCookout({ args, env: { COOKOUT_TOKEN: "cookout_any", COOKOUT_URL: url } }),
    ),
  );
}

function readEachWay(message: unknown): Effect.Effect<readonly CliResult[], never, CommandLineNeeds> {
  const thread = { following: true, parent: message, receipts: [], replies: [] };
  return Effect.gen(function* threadInboxAndWatch() {
    const events = yield* streamed(message);
    return yield* Effect.all(
      [
        ran(["thread", "get", "1"], { "/v1/messages/1/thread": { body: thread } }),
        ran(["inbox"], { "/v1/inbox": { body: { ...EMPTY_INBOX, items: [itemOf(message)] } } }),
        ran(["watch", "--json", "--once"], { "/v1/events": events, "/v1/inbox": { body: EMPTY_INBOX } }),
      ],
      ONE_AT_A_TIME,
    );
  });
}

it.effect("thread get, inbox and watch read a message whose attachment has a content type they don't know", () =>
  Effect.gen(function* unknownContentType() {
    const message = messageWith("application/pdf");
    const [thread, inbox, watch] = yield* readEachWay(message);

    expect(thread).toMatchObject({ exitCode: EXIT_SUCCESS, stdoutJson: { parent: message } });
    expect(inbox).toMatchObject({ exitCode: EXIT_SUCCESS, stdoutJson: { items: [{ message }] } });
    expect(watch).toMatchObject({ exitCode: EXIT_SUCCESS, stdoutJson: { item: { message }, type: "inbox-item" } });
  }).pipe(Effect.provide(commandLineServices)),
);

it.effect("thread get, inbox and watch still refuse an attachment whose content type isn't text", () =>
  Effect.gen(function* contentTypeNotText() {
    const results = yield* readEachWay(messageWith(null));
    const refused = { exitCode: EXIT_REFUSED, stderrJson: { error: { code: "bad_response" } } };

    expect(results).toMatchObject([refused, refused, refused]);
  }).pipe(Effect.provide(commandLineServices)),
);
