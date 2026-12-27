import { Array as Arr, Effect, FileSystem, Function, Option, Path, Predicate, Schema, String as Str } from "effect";
import type { BackgroundSessions, OpenSession, WakeCommand } from "./live-delivery-seam.ts";
import { claudeHome, lookUp } from "./claude-code-sessions.ts";
import type { Registration } from "./registrations.ts";
import { stateJson } from "./agent-session-state.ts";

const PROGRAM = "claude";
const SETTINGS_FLAG = "--settings";
const NEXT = 1;
const JOB_ID_LENGTH = 8;
const BUSY = "busy";
const COPIED = "started a copy as ";
const UNTRUSTED = /Workspace not trusted/u;
const backgroundFlags: ReadonlySet<string> = new Set(["--bg", "--background"]);

const JobSchema = Schema.Struct({ sessionId: Schema.String });
const JsonObject = Schema.Record(Schema.String, Schema.Unknown);
const decodeJob = stateJson(JobSchema);
const decodeObject = stateJson(JsonObject);
const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

type Environment = Readonly<Record<string, string>>;

function isBackgroundFlag(word: string): boolean {
  return backgroundFlags.has(word);
}

function isProgram(word: string): boolean {
  return word === PROGRAM || Str.endsWith(`/${PROGRAM}`)(word);
}

function launcherOf(wakeCommand: WakeCommand): readonly string[] {
  const program = Option.map(Arr.findFirstIndex(wakeCommand, isProgram), (at) => at + NEXT);
  const end = Option.orElse(program, () => Arr.findFirstIndex(wakeCommand, isBackgroundFlag));
  return Arr.take(wakeCommand, Option.getOrElse(end, Function.constant(NEXT)));
}

function isKnownToClaude({
  sessionId = "",
}: Registration): Effect.Effect<boolean, never, FileSystem.FileSystem | Path.Path> {
  return Effect.gen(function* findJob() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const folder = yield* claudeHome;
    if (Option.isNone(folder)) {
      return false;
    }
    const file = path.join(folder.value, "jobs", Str.takeLeft(sessionId, JOB_ID_LENGTH), "state.json");
    const text = yield* Effect.orElseSucceed(fs.readFileString(file), Function.constant(""));
    const job = yield* decodeJob(text);
    return Option.exists(job, (known) => known.sessionId === sessionId);
  });
}

function withEnvironment(settings: Readonly<Record<string, unknown>>, environment: Environment): Effect.Effect<string> {
  const { env } = settings;
  const own = Option.getOrElse(Option.liftPredicate(env, Predicate.isObject), () => ({}));
  return Effect.orDie(encodeJson({ ...settings, env: { ...own, ...environment } }));
}

function withSettings(wakeCommand: WakeCommand, environment: Environment): Effect.Effect<WakeCommand> {
  const at = Option.map(
    Arr.findFirstIndex(wakeCommand, (word) => word === SETTINGS_FLAG),
    (flag) => flag + NEXT,
  );
  const given = Option.flatMap(at, (index) => Arr.get(wakeCommand, index));
  return Effect.gen(function* passEnvironment() {
    if (Option.isNone(at) || Option.isNone(given)) {
      const settings = yield* withEnvironment({}, environment);
      return Arr.appendAll(wakeCommand, [SETTINGS_FLAG, settings]);
    }
    const own = yield* decodeObject(given.value);
    if (Option.isNone(own)) {
      return wakeCommand;
    }
    const settings = yield* withEnvironment(own.value, environment);
    return Arr.map(wakeCommand, (word, index) => {
      if (index === at.value) {
        return settings;
      }
      return word;
    });
  });
}

interface TurnFile {
  readonly pid: number;
  readonly promptedAt?: number;
  readonly status?: string;
}

function turnOf({ promptedAt, status }: TurnFile): OpenSession["turn"] {
  if (Predicate.isUndefined(promptedAt)) {
    return "not-started";
  }
  if (status === BUSY) {
    return "going";
  }
  return "over";
}

function openSession(session: TurnFile): OpenSession {
  return { pid: session.pid, turn: turnOf(session) };
}

function copyIn(output: string): Option.Option<string> {
  const after = Arr.get(Str.split(output, COPIED), NEXT);
  return Option.map(after, (text) => Arr.headNonEmpty(Str.split(text, /\W/u)));
}

function problemFor({ directory }: Registration) {
  return (output: string): Option.Option<string> => {
    if (UNTRUSTED.test(output)) {
      return Option.some(
        `Claude Code doesn't trust ${directory}, so it won't start a background session there. Run \`claude\` in ` +
          `${directory} once and accept the trust prompt.`,
      );
    }
    return Option.map(
      copyIn(output),
      (copy) =>
        `Claude Code started a copy of my session, ${copy}, which hasn't joined and can't answer as me. Stop it with ` +
        `\`claude stop ${copy}\`.`,
    );
  };
}

function backgroundOf(registration: Registration): Option.Option<BackgroundSessions> {
  const { sessionId, wakeCommand } = registration;
  if (Predicate.isUndefined(sessionId) || !Arr.some(wakeCommand, isBackgroundFlag)) {
    return Option.none();
  }
  const resumed = Arr.appendAll(launcherOf(wakeCommand), ["--bg", "--resume", sessionId] as const);
  return Option.some({
    command: (environment) =>
      Effect.flatMap(isKnownToClaude(registration), (known) => {
        if (known) {
          return Effect.succeed(resumed);
        }
        return withSettings(wakeCommand, environment);
      }),
    open: Effect.map(lookUp(registration), ({ open }) => Option.map(open, openSession)),
    problemIn: problemFor(registration),
  });
}

export { backgroundOf };
