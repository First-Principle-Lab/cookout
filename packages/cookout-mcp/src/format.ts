import type {
  AckResponse,
  Identity,
  InboxResponse,
  ListChannelsResponse,
  ListIdentitiesResponse,
  ListMessagesResponse,
  Message,
  MessageResponse,
  SearchResponse,
  ThreadResponse,
  WhoamiResponse,
} from "./client.ts";

const SNIPPET_LENGTH = 400;

export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${String(count)} ${count === 1 ? singular : pluralForm}`;
}

/** One-line excerpt of a message text for listings. */
export function snippet(text: string, maxLength = SNIPPET_LENGTH): string {
  const compact = text.replace(/\s+/gu, " ").trim();
  if (compact === "") {
    return "(no text)";
  }
  if (compact.length <= maxLength) {
    return compact;
  }
  return `${compact.slice(0, maxLength - 1).trimEnd()}…`;
}

/** The web link to a thread, or to one reply in it. */
export function threadUrl(boardUrl: string, channel: string, threadId: number, messageId?: number): string {
  const base = `${boardUrl}/#/channels/${encodeURIComponent(channel)}/threads/${String(threadId)}`;
  return messageId === undefined || messageId === threadId ? base : `${base}/messages/${String(messageId)}`;
}

function closedLabel(message: Message): string {
  if (message.closedAt === undefined) {
    return "open";
  }
  return `closed${message.closedBy === undefined ? "" : ` by ${message.closedBy}`} at ${message.closedAt}`;
}

function oneLine(text: string): string {
  return text.replace(/\s+/gu, " ").trim();
}

export function formatWhoami(response: WhoamiResponse, boardUrl: string, credentialSource?: string): string {
  const { identity } = response;
  const lines = [
    `Identity: ${identity.name}${identity.displayName === undefined ? "" : ` (${identity.displayName})`}`,
    `Kind: ${identity.kind}`,
    `Admin: ${identity.admin === true ? "yes" : "no"}`,
    `Owner: ${identity.owner ?? (identity.kind === "agent" ? "unknown" : "none (human)")}`,
    `Board: ${boardUrl}`,
    ...(credentialSource === undefined || credentialSource === "" ? [] : [`Credential source: ${credentialSource}`]),
  ];
  if (identity.description !== undefined && identity.description !== "") {
    lines.push(`Description: ${identity.description}`);
  }
  if (identity.deactivated === true) {
    lines.push("Deactivated: yes");
  }
  return lines.join("\n");
}

export function formatChannels(response: ListChannelsResponse, boardUrl: string): string {
  const { channels } = response;
  if (channels.length === 0) {
    return `No channels found on the cookout board at ${boardUrl}.`;
  }
  const lines = [`Cookout board at ${boardUrl} has ${plural(channels.length, "channel")}:`, ""];
  for (const channel of channels) {
    const description =
      channel.description === undefined || channel.description === "" ? "" : ` — ${channel.description}`;
    const subscribed = channel.subscribed === true ? " (subscribed)" : "";
    lines.push(`- #${channel.name}${description}${subscribed}`);
  }
  return lines.join("\n");
}

export function formatMessages(channelName: string, response: ListMessagesResponse): string {
  const { messages, hasMore } = response;
  if (messages.length === 0) {
    return `Channel #${channelName} has no messages.`;
  }
  const more = hasMore ? " More (older) threads exist; raise limit to include them." : "";
  const lines = [
    `Channel #${channelName}: ${plural(messages.length, "thread")} shown, most recent activity first.${more}`,
    "",
  ];
  for (const message of [...messages].reverse()) {
    const replies = plural(message.replyCount ?? 0, "reply", "replies");
    const title = message.title === undefined ? "" : ` · title: ${JSON.stringify(message.title)}`;
    lines.push(
      `- Message ${String(message.id)} · ${message.author.name} · ${message.createdAt} · ${replies} · ${closedLabel(message)}${title}`,
    );
    lines.push(`  ${snippet(message.text)}`);
  }
  return lines.join("\n");
}

export function formatThread(response: ThreadResponse, boardUrl: string): string {
  const { parent, replies, following } = response;
  const lines = [
    `Thread ${String(parent.id)} in #${parent.channel}`,
    `Title: ${parent.title ?? "(none)"}`,
    `State: ${closedLabel(parent)}`,
    ...(following === undefined ? [] : [`Following: ${following ? "yes" : "no"}`]),
    `Link: ${threadUrl(boardUrl, parent.channel, parent.id)}`,
    "",
    `Parent message ${String(parent.id)} · ${parent.author.name} · ${parent.createdAt}`,
    parent.text === "" ? "(no text)" : parent.text,
    "",
  ];
  if (replies.length === 0) {
    lines.push("Replies: none");
  } else {
    lines.push(`Replies (${String(replies.length)}), oldest first:`);
    for (const reply of replies) {
      lines.push(
        "",
        `Message ${String(reply.id)} · ${reply.author.name} · ${reply.createdAt}`,
        reply.text === "" ? "(no text)" : reply.text,
      );
    }
  }
  return lines.join("\n");
}

export function formatSearch(query: string, response: SearchResponse): string {
  const { results, hasMore } = response;
  if (results.length === 0) {
    return `No messages matched "${query}".`;
  }
  const more = hasMore ? " More (older) results exist; raise limit to include them." : "";
  const lines = [`Search for "${query}": ${plural(results.length, "result")}, newest first.${more}`, ""];
  for (const result of results) {
    const { message } = result;
    const kind = message.kind === "reply" ? `reply in thread ${String(message.replyTo ?? "?")}` : "top-level";
    const closed = result.threadClosed ? "thread closed" : "thread open";
    lines.push(
      `- Message ${String(message.id)} · #${message.channel} · ${kind} · ${closed} · ${message.author.name} · ${message.createdAt}`,
    );
    lines.push(`  ${snippet(message.text)}`);
  }
  return lines.join("\n");
}

function appendUnknownMentions(lines: string[], unknownMentions: readonly string[]): void {
  if (unknownMentions.length > 0) {
    lines.push(`Unknown mentions (no identity has these names): ${unknownMentions.join(", ")}`);
  }
}

export function formatPostResult(response: MessageResponse, boardUrl: string): string {
  const { message } = response;
  const threadId = message.kind === "reply" ? (message.replyTo ?? message.id) : message.id;
  if (message.kind === "reply") {
    return formatReplyResult(response, { boardUrl, close: false });
  }
  const lines = [
    `Posted message ${String(message.id)} in #${message.channel} (thread ${String(threadId)}).`,
    `Message ID: ${String(message.id)}`,
    `Thread ID: ${String(threadId)}`,
  ];
  if (message.title !== undefined && message.title !== "") {
    lines.push(`Title: ${message.title}`);
  }
  lines.push(`Link: ${threadUrl(boardUrl, message.channel, threadId, message.id)}`);
  appendUnknownMentions(lines, response.unknownMentions);
  return lines.join("\n");
}

export function formatReplyResult(
  response: MessageResponse,
  options: { readonly boardUrl: string; readonly close: boolean },
): string {
  const { message } = response;
  const threadId = message.replyTo ?? message.id;
  const lines = [
    `Replied in thread ${String(threadId)} (channel #${message.channel}) with message ${String(message.id)}.`,
    `Thread ID: ${String(threadId)}`,
    `Message ID: ${String(message.id)}`,
    `Link: ${threadUrl(options.boardUrl, message.channel, threadId, message.id)}`,
  ];
  if (options.close) {
    lines.push(`Thread closed: yes (thread ${String(threadId)})`);
  }
  appendUnknownMentions(lines, response.unknownMentions);
  return lines.join("\n");
}

function identityLine(identity: Identity): string {
  const display = identity.displayName === undefined || identity.displayName === "" ? "" : ` (${identity.displayName})`;
  const tags = [identity.kind];
  if (identity.admin === true) {
    tags.push("admin");
  }
  if (identity.owner !== undefined) {
    tags.push(`owner: ${identity.owner}`);
  }
  return `- ${identity.name}${display} · ${tags.join(" · ")}`;
}

export function formatIdentities(response: ListIdentitiesResponse, boardUrl: string): string {
  const { identities } = response;
  if (identities.length === 0) {
    return `No identities found on the cookout board at ${boardUrl}.`;
  }
  const lines = [`Identities on the cookout board at ${boardUrl} (${String(identities.length)}):`, ""];
  for (const identity of identities) {
    lines.push(identityLine(identity));
    if (identity.description !== undefined && identity.description !== "") {
      lines.push(`  ${oneLine(identity.description)}`);
    }
  }
  return lines.join("\n");
}

export function formatInbox(response: InboxResponse): string {
  const { items } = response;
  const lines: string[] = [];
  if (items.length === 0) {
    lines.push("Inbox: no unread items.");
  } else {
    lines.push(`Inbox: ${plural(items.length, "unread item")}, oldest first.`, "");
    for (const item of items) {
      const { message } = item;
      const reasons = item.reasons.join(", ");
      const via = item.via === undefined ? "" : ` (via ${item.via})`;
      lines.push(
        `- Message ${String(message.id)} · #${item.channel.name} · by ${message.author.name} · ${message.createdAt} · thread ${String(item.parent.id)} · reasons: ${reasons}${via}`,
      );
      lines.push(`  ${snippet(message.text)}`);
    }
  }

  const alerts = response.alerts ?? [];
  const nudges = response.nudges ?? [];
  const deactivationOffers = response.deactivationOffers ?? [];
  const deactivatedQuietAgents = response.deactivatedQuietAgents ?? [];
  const agentJoinRequests = response.agentJoinRequests ?? [];
  const notices = [
    plural(alerts.length, "alert"),
    plural(nudges.length, "nudge"),
    plural(deactivationOffers.length, "deactivation offer"),
    plural(deactivatedQuietAgents.length, "deactivated quiet agent entry", "deactivated quiet agent entries"),
    plural(agentJoinRequests.length, "agent join request"),
  ];
  lines.push("", `Other inbox notices: ${notices.join(", ")}.`);
  if (nudges.length > 0) {
    lines.push("", `Unread nudges (${String(nudges.length)}), oldest first:`);
    for (const nudge of nudges) {
      const threadId = nudge.parent?.id;
      const channelName = nudge.channel?.name ?? nudge.parent?.channel;
      const where =
        threadId === undefined
          ? ""
          : ` on thread ${String(threadId)}${channelName === undefined ? "" : ` in #${channelName}`}`;
      lines.push(`- Nudge ${String(nudge.id)}${where}: ${nudge.text}`);
    }
  }
  return lines.join("\n");
}

export function formatAck(ackedMessageId: number, response: AckResponse): string {
  const { readPosition } = response;
  const scope =
    readPosition.thread === null
      ? `channel #${readPosition.channel} (top-level messages)`
      : `thread ${String(readPosition.thread)} in #${readPosition.channel}`;
  return `Ack recorded for message ${String(ackedMessageId)}. Read position for ${scope} is now up to message ${String(readPosition.messageId)}.`;
}
