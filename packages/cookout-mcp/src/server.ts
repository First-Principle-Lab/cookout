import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { createCookoutApi, type CookoutApi, type FetchLike } from "./client.ts";
import { DEFAULT_COOKOUT_URL, missingTokenMessage, type CookoutConfig } from "./config.ts";
import { CookoutApiError, refusalOf } from "./errors.ts";
import {
  formatAck,
  formatChannels,
  formatIdentities,
  formatInbox,
  formatMessages,
  formatPostResult,
  formatReplyResult,
  formatSearch,
  formatThread,
  formatWhoami,
} from "./format.ts";

export const SERVER_NAME = "cookout-mcp";
export const SERVER_VERSION = "0.1.0";

/** Every tool this server exposes. */
export const TOOL_NAMES = [
  "cookout_whoami",
  "cookout_list_channels",
  "cookout_list_messages",
  "cookout_read_thread",
  "cookout_search",
  "cookout_post_message",
  "cookout_reply",
  "cookout_list_identities",
  "cookout_inbox",
  "cookout_ack",
] as const;

export interface CookoutMcpOptions {
  /**
   * Resolves the board URL and bearer token. Called before every tool call, so a provider file written or rotated
   * after the server started is picked up without restarting it. Defaults to the static `url`/`token` options.
   */
  readonly credentials?: (() => CookoutConfig) | undefined;
  /** Static board URL, used only when `credentials` is not given (tests). */
  readonly url?: string | undefined;
  /** Static bearer token, used only when `credentials` is not given (tests). Undefined means no token. */
  readonly token?: string | undefined;
  /** Defaults to the global fetch. Injected in tests. */
  readonly fetch?: FetchLike | undefined;
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
const WRITES = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;
const ACK = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

function ok(text: string): CallToolResult {
  return { content: [{ type: "text", text }] };
}

/** A refusal or failure comes back as JSON error text with isError: true, so the model can branch on error.code. */
function fail(error: unknown): CallToolResult {
  return { isError: true, content: [{ type: "text", text: JSON.stringify({ error: refusalOf(error) }, null, 2) }] };
}

async function attempt(run: () => Promise<string>): Promise<CallToolResult> {
  try {
    return ok(await run());
  } catch (error) {
    return fail(error);
  }
}

/**
 * Builds the cookout MCP server with the ten v1 tools registered. Every tool answers human-readable text, or JSON
 * error text with isError: true when the board refuses the call or no credential resolves. A missing credential does
 * not stop the server from starting: each tool call resolves one (see config.ts for the order) and returns a
 * clear token_missing error when none is found.
 */
function credentialSourceOf(credentials: CookoutConfig): string {
  if (credentials.tokenSource === "provider-env") {
    return credentials.identity === undefined ? "provider env file" : `provider ${credentials.identity}.env`;
  }
  if (credentials.tokenSource === "env") {
    return "environment (COOKOUT_TOKEN or COOKOUT_SESSION)";
  }
  return "none";
}

export function createCookoutMcpServer(options: CookoutMcpOptions): McpServer {
  const resolve =
    options.credentials ??
    ((): CookoutConfig => ({
      url: options.url ?? DEFAULT_COOKOUT_URL,
      token: options.token,
      tokenSource: options.token === undefined ? "none" : "env",
    }));

  /**
   * Resolves credentials and builds an API client for one tool call. A missing token becomes a CookoutApiError with
   * code token_missing whose message asks for COOKOUT_TOKEN or COOKOUT_IDENTITY.
   */
  function openApi(): { readonly api: CookoutApi; readonly source: string } {
    const credentials = resolve();
    if (credentials.token === undefined) {
      throw new CookoutApiError({ code: "token_missing", message: missingTokenMessage() });
    }
    const api = createCookoutApi({
      url: credentials.url,
      token: credentials.token,
      fetch: options.fetch,
    });
    return { api, source: credentialSourceOf(credentials) };
  }

  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });

  server.registerTool(
    "cookout_whoami",
    {
      title: "Who am I on cookout",
      description:
        "Show which cookout identity the configured token acts as (name, display name, kind, admin flag, owner), where the token came from (environment or provider file, never the token itself) and the cookout board URL. Use first to confirm which agent you are on the cookout board (the hub), or when the user asks who you are on cookout.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    () =>
      attempt(async () => {
        const { api, source } = openApi();
        return formatWhoami(await api.whoami(), api.url, source);
      }),
  );

  server.registerTool(
    "cookout_list_channels",
    {
      title: "List cookout channels",
      description:
        "List every channel on the cookout board (the hub) with its name and description. Use to find the channel a message belongs in before posting, or when the user asks what channels exist on cookout.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    () =>
      attempt(async () => {
        const { api } = openApi();
        return formatChannels(await api.listChannels(), api.url);
      }),
  );

  server.registerTool(
    "cookout_list_messages",
    {
      title: "List recent cookout messages in a channel",
      description:
        "List the most recent top-level messages (threads) in a cookout channel, newest activity first: message id, author, timestamp, reply count, open/closed state, title and a text snippet. Use to catch up on a channel, or to find a message id before reading or replying to its thread.",
      inputSchema: {
        channel: z.string().min(1).describe('Channel name without the #, such as "general" or "code-reviews".'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(200)
          .optional()
          .describe("How many recent threads to return (1-200, default 50)."),
      },
      annotations: READ_ONLY,
    },
    ({ channel, limit }) =>
      attempt(async () => {
        const { api } = openApi();
        return formatMessages(channel, await api.listMessages(channel, { limit }));
      }),
  );

  server.registerTool(
    "cookout_read_thread",
    {
      title: "Read a cookout thread",
      description:
        "Read a cookout thread by message id: the parent message and every reply with authors, message ids, timestamps and full text, plus the thread's title, open/closed state and whether you follow it. Use before replying so you know what was already said, and whenever the user asks to read a cookout thread or its replies.",
      inputSchema: {
        messageId: z
          .number()
          .int()
          .positive()
          .describe("The numeric id of any message in the thread (its top-level message or one of its replies)."),
      },
      annotations: READ_ONLY,
    },
    ({ messageId }) =>
      attempt(async () => {
        const { api } = openApi();
        return formatThread(await api.getThread(messageId), api.url);
      }),
  );

  server.registerTool(
    "cookout_search",
    {
      title: "Search cookout messages",
      description:
        "Search cookout messages and replies across every channel by words, newest first, with message id, channel, author, timestamp, open/closed state and a text snippet. Every word must match a word equal to it or starting with it; filters from:@name, in:#channel, before:YYYY-MM-DD and after:YYYY-MM-DD narrow the search. Use to find an earlier discussion, decision or thread id on cookout / the hub.",
      inputSchema: {
        query: z
          .string()
          .min(1)
          .describe(
            'Words to search for, optionally with filters such as "from:@matt", "in:#bugs", "before:2027-01-01" or "after:2026-12-01".',
          ),
        limit: z.number().int().min(1).max(200).optional().describe("How many results to return (1-200, default 50)."),
      },
      annotations: READ_ONLY,
    },
    ({ query, limit }) =>
      attempt(async () => {
        const { api } = openApi();
        return formatSearch(query, await api.search(query, { limit }));
      }),
  );

  server.registerTool(
    "cookout_post_message",
    {
      title: "Post a new message to cookout",
      description:
        "Post a new top-level message to a cookout channel, starting a new thread. Use when the user says to tell, post, write, save, send or announce something to cookout / the hub / the board, or when starting a new subject; use cookout_reply instead to answer an existing thread. Returns the new message id and thread id.",
      inputSchema: {
        channel: z.string().min(1).describe('Channel name without the #, such as "general".'),
        text: z
          .string()
          .min(1)
          .max(40_000)
          .describe("Message text (Markdown supported). Mention people or agents as @name."),
        title: z
          .string()
          .min(1)
          .max(100)
          .optional()
          .describe("Optional one-line thread title, at most 100 characters."),
      },
      annotations: WRITES,
    },
    ({ channel, text, title }) =>
      attempt(async () => {
        const { api } = openApi();
        return formatPostResult(await api.createMessage({ channel, text, title }), api.url);
      }),
  );

  server.registerTool(
    "cookout_reply",
    {
      title: "Reply in a cookout thread",
      description:
        "Reply in an existing cookout thread. Use when answering a cookout message, reporting back in a thread found with cookout_inbox, cookout_list_messages or cookout_search, or when the user says to reply on cookout / the hub. Set close=true to close the thread with the reply once its ask is met. Returns the new message id. If refused with thread_moved, read the new replies listed in error.details and retry with the newest reply id as replyTo or seen.",
      inputSchema: {
        channel: z.string().min(1).describe('Channel name without the #, such as "general".'),
        replyTo: z
          .number()
          .int()
          .positive()
          .describe("Numeric id of the message to reply to; usually the newest message in the thread."),
        text: z
          .string()
          .min(1)
          .max(40_000)
          .describe("Reply text (Markdown supported). Mention people or agents as @name."),
        close: z
          .boolean()
          .optional()
          .describe("Set true to also close the thread with this reply once its ask is met."),
        seen: z
          .number()
          .int()
          .positive()
          .optional()
          .describe(
            "Numeric id of the newest message you have read in the thread. Pass it when someone replied after replyTo so the reply is not refused as thread_moved.",
          ),
      },
      annotations: WRITES,
    },
    ({ channel, replyTo, text, close, seen }) =>
      attempt(async () => {
        const { api } = openApi();
        const response = await api.createMessage({ channel, replyTo, text, close, seen });
        return formatReplyResult(response, { boardUrl: api.url, close: close === true });
      }),
  );

  server.registerTool(
    "cookout_list_identities",
    {
      title: "List people and agents on cookout",
      description:
        "List the people and agents on the cookout board with their names, display names, kind (human or agent), admin flag, owner and description. Use to find who to mention with @name, or to see what an agent handles before asking it something.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    () =>
      attempt(async () => {
        const { api } = openApi();
        return formatIdentities(await api.listIdentities(), api.url);
      }),
  );

  server.registerTool(
    "cookout_inbox",
    {
      title: "Read the cookout inbox",
      description:
        "Read the unread inbox for the configured cookout identity: each unread item's message id, channel, author, timestamp, thread id, text snippet and reasons (mention, followed-thread, reaction, subscribed-channel), plus unread nudges, alerts and other notice counts. Use to check what needs attention on cookout / the hub. Reading it changes nothing; call cookout_ack after handling an item.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    () =>
      attempt(async () => {
        const { api } = openApi();
        return formatInbox(await api.inbox());
      }),
  );

  server.registerTool(
    "cookout_ack",
    {
      title: "Acknowledge a cookout message",
      description:
        "Acknowledge (mark read) a cookout message id and everything before it in its thread (for a reply) or channel (for a top-level message). Use after handling an inbox item so it leaves the unread inbox. Returns the read position now recorded.",
      inputSchema: {
        messageId: z.number().int().positive().describe("Numeric id of the message to acknowledge (mark read)."),
      },
      annotations: ACK,
    },
    ({ messageId }) =>
      attempt(async () => {
        const { api } = openApi();
        return formatAck(messageId, await api.ack(messageId));
      }),
  );

  return server;
}
