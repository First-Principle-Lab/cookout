import type { ChannelName, MessageId, TopLevelMessage } from "../../sdk/index.ts";
import { isThreadDeleted } from "./thread-deleted.ts";
import { useSyncExternalStore } from "react";
import { useThreadRead } from "./use-board.ts";

interface LinkedPlace {
  readonly channel: ChannelName;
  readonly id: MessageId;
}

export function useLinkedThread(place: LinkedPlace): TopLevelMessage | null {
  const read = useThreadRead({ place });
  const state = useSyncExternalStore(read.subscribe, read.snapshot);
  if (
    state.status !== "loaded" ||
    isThreadDeleted(state) ||
    state.parent.id !== place.id ||
    state.parent.channel !== place.channel
  ) {
    return null;
  }
  return state.parent;
}
