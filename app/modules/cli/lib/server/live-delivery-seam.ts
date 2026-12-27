import type { Array as Arr, Effect, FileSystem, Option, Path } from "effect";
import type { InboxItem } from "../../../sdk/index.ts";
import type { Registration } from "./registrations.ts";
import type { Secrets } from "../../../secrets/server.ts";

type LiveDeliveryNeeds = FileSystem.FileSystem | Path.Path | Secrets;

type Reach =
  | { readonly kind: "none" }
  | { readonly kind: "closed"; readonly reason: string }
  | {
      readonly kind: "open";
      readonly post: (items: readonly InboxItem[]) => Effect.Effect<void, string, LiveDeliveryNeeds>;
    };

type LiveDeliveryWarning = Readonly<Record<string, string>> & {
  readonly fix: string;
  readonly warning: string;
};

type WakeCommand = Arr.NonEmptyReadonlyArray<string>;

interface OpenSession {
  readonly pid: number;
  readonly turn: "going" | "not-started" | "over";
}

interface BackgroundSessions {
  readonly command: (
    environment: Readonly<Record<string, string>>,
  ) => Effect.Effect<WakeCommand, never, LiveDeliveryNeeds>;
  readonly open: Effect.Effect<Option.Option<OpenSession>, never, LiveDeliveryNeeds>;
  readonly problemIn: (output: string) => Option.Option<string>;
}

interface HarnessLiveDelivery {
  readonly ackWithinMinutes: number;
  readonly backgroundOf: (registration: Registration) => Option.Option<BackgroundSessions>;
  readonly inboundWarning: (
    registration: Registration,
  ) => Effect.Effect<Option.Option<LiveDeliveryWarning>, never, LiveDeliveryNeeds>;
  readonly reachOf: (registration: Registration) => Effect.Effect<Reach, never, LiveDeliveryNeeds>;
  readonly refusedAsBusy: (output: string) => boolean;
}

export type {
  BackgroundSessions,
  HarnessLiveDelivery,
  LiveDeliveryNeeds,
  LiveDeliveryWarning,
  OpenSession,
  Reach,
  WakeCommand,
};
