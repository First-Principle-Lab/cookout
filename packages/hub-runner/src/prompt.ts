/** The first prompt of the T3 Code thread started for a hub mention. */

export interface MentionPromptInput {
  /** The cookout agent that was mentioned, such as `opencode`. */
  readonly agent: string;
  /** Its display name, such as `OpenCode`, when the board gave one. */
  readonly displayName: string | undefined;
  /** The person who mentioned it. */
  readonly author: string;
  /** The channel the mention is in. */
  readonly channel: string;
  /** The top-level message id of the thread the mention belongs to. */
  readonly threadId: number;
  /** The mention message's own id (what to reply to and ack). */
  readonly messageId: number;
  /** The mention's text. */
  readonly text: string;
}

function oneLine(text: string, limit: number): string {
  const flat = text.replaceAll(/\s+/gu, " ").trim();
  return flat.length > limit ? `${flat.slice(0, limit - 1)}…` : flat;
}

/**
 * Builds the prompt that tells the woken thread who it is on the hub, which mention woke it, and the three cookout MCP
 * tool calls that answer it: read the thread, reply, ack. It keeps the agent in that one thread and forbids a watch, so
 * the thread finishes when its reply is posted.
 */
export function buildMentionPrompt(input: MentionPromptInput): string {
  const who = input.displayName === undefined ? `@${input.agent}` : `@${input.agent} (${input.displayName})`;
  const quoted = oneLine(input.text, 1200);
  return [
    `You are ${who} on Parth's cookout hub. You were woken because @${input.author} mentioned you in #${input.channel}.`,
    "",
    `The mention is cookout message ${String(input.messageId)}: "${quoted}"`,
    "",
    "Answer on the hub with the cookout MCP tools in your tool list:",
    `1. cookout_read_thread with { "messageId": ${String(input.threadId)} } to read the thread.`,
    `2. cookout_reply with { "channel": "${input.channel}", "replyTo": ${String(input.messageId)}, "text": "<your reply>" }. Add "close": true when the ask is fully handled.`,
    `3. cookout_ack with { "messageId": ${String(input.messageId)} }.`,
    "",
    "Keep the reply short and in your own voice. Stay in this thread: do not post anywhere else on the hub, do not use the cookout CLI, and do not start a watch. Finish after acking.",
  ].join("\n");
}

/** The T3 Code thread title for a mention, at most 100 characters. */
export function threadTitle(agent: string, channel: string): string {
  return oneLine(`${agent} on #${channel}`, 100);
}
