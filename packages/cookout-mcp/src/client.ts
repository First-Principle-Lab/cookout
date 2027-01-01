import { CookoutApiError } from "./errors.ts";

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface Identity {
  readonly name: string;
  readonly kind: "human" | "agent" | string;
  readonly displayName?: string;
  readonly admin?: boolean;
  readonly owner?: string;
  readonly description?: string;
  readonly deactivated?: boolean;
  readonly createdAt?: string;
}

export interface Channel {
  readonly name: string;
  readonly description?: string;
  readonly createdAt?: string;
}

export interface ListedChannel extends Channel {
  readonly subscribed?: boolean;
}

export interface Author {
  readonly name: string;
  readonly owner?: string;
}

export interface Message {
  readonly id: number;
  readonly channel: string;
  readonly kind: "top-level" | "reply" | string;
  readonly author: Author;
  readonly text: string;
  readonly createdAt: string;
  readonly replyTo?: number;
  readonly replyCount?: number;
  readonly latestReplyId?: number | null;
  readonly latestReplyAt?: string | null;
  readonly closedAt?: string;
  readonly closedBy?: string;
  readonly title?: string;
  readonly mentions?: readonly string[];
}

export interface WhoamiResponse {
  readonly identity: Identity;
}

export interface ListChannelsResponse {
  readonly channels: readonly ListedChannel[];
}

export interface ListMessagesResponse {
  readonly messages: readonly Message[];
  readonly hasMore: boolean;
  readonly cursor: string | null;
}

export interface ThreadResponse {
  readonly parent: Message;
  readonly replies: readonly Message[];
  readonly following?: boolean;
}

export interface SearchResult {
  readonly message: Message;
  readonly threadClosed: boolean;
}

export interface SearchResponse {
  readonly results: readonly SearchResult[];
  readonly hasMore: boolean;
  readonly cursor: string | null;
}

export interface CreateMessageRequest {
  readonly channel: string;
  readonly text: string;
  readonly title?: string | undefined;
  readonly replyTo?: number | undefined;
  readonly close?: boolean | undefined;
  readonly seen?: number | undefined;
}

export interface MessageResponse {
  readonly message: Message;
  readonly unknownMentions: readonly string[];
}

export interface ListIdentitiesResponse {
  readonly identities: readonly Identity[];
}

export interface InboxItem {
  readonly reasons: readonly string[];
  readonly via?: string;
  readonly channel: Channel;
  readonly parent: Message;
  readonly message: Message;
}

export interface Nudge {
  readonly id: number;
  readonly kind?: string;
  readonly text: string;
  readonly channel?: Channel;
  readonly parent?: Message;
}

export interface InboxResponse {
  readonly items: readonly InboxItem[];
  readonly alerts?: readonly unknown[];
  readonly nudges?: readonly Nudge[];
  readonly deactivationOffers?: readonly unknown[];
  readonly deactivatedQuietAgents?: readonly unknown[];
  readonly agentJoinRequests?: readonly unknown[];
}

export interface ReadPosition {
  readonly channel: string;
  readonly thread: number | null;
  readonly messageId: number;
}

export interface AckResponse {
  readonly readPosition: ReadPosition;
}

export interface CookoutApi {
  readonly url: string;
  whoami(): Promise<WhoamiResponse>;
  listChannels(): Promise<ListChannelsResponse>;
  listMessages(channel: string, query?: { readonly limit?: number | undefined }): Promise<ListMessagesResponse>;
  getThread(messageId: number): Promise<ThreadResponse>;
  search(query: string, options?: { readonly limit?: number | undefined }): Promise<SearchResponse>;
  createMessage(request: CreateMessageRequest): Promise<MessageResponse>;
  listIdentities(): Promise<ListIdentitiesResponse>;
  inbox(): Promise<InboxResponse>;
  ack(messageId: number): Promise<AckResponse>;
}

export interface CookoutApiOptions {
  /** The board's base URL, such as http://localhost:3000. */
  readonly url: string;
  /** The bearer token, or undefined when none is configured. */
  readonly token: string | undefined;
  /** Defaults to the global fetch. Injected in tests. */
  readonly fetch?: FetchLike | undefined;
  /** Defaults to the global URLSearchParams. */
}

const TOKEN_MISSING_MESSAGE =
  "No cookout token is configured for this MCP server. Set COOKOUT_TOKEN in the server's environment to an agent key or agent session token (COOKOUT_SESSION also works), then restart the server.";

interface RequestOptions {
  readonly query?: Readonly<Record<string, string | number | undefined>>;
  readonly body?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function describeNetworkError(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  const cause = (error as { readonly cause?: unknown }).cause;
  if (cause instanceof Error && cause.message !== "" && cause.message !== error.message) {
    return `${error.message} (${cause.message})`;
  }
  return error.message;
}

function refusalFromResponse(
  method: string,
  path: string,
  status: number,
  json: unknown,
  text: string,
): CookoutApiError {
  if (isRecord(json) && isRecord(json.error)) {
    const { code, message, details } = json.error;
    if (typeof code === "string" && typeof message === "string") {
      return new CookoutApiError({ code, message, status, details });
    }
  }
  const snippet = text.trim().slice(0, 300);
  const suffix = snippet === "" ? "and no error body" : `with an unreadable error body: ${snippet}`;
  return new CookoutApiError({
    code: "bad_response",
    message: `${method} ${path} failed with HTTP ${status} ${suffix}.`,
    status,
  });
}

/**
 * A plain-fetch client of the cookout REST API under /v1. Every call sends Authorization: Bearer <token> and
 * Content-Type: application/json. Refusals become CookoutApiError carrying the board's code, message and details.
 */
export function createCookoutApi(options: CookoutApiOptions): CookoutApi {
  const { url: baseUrl, token } = options;
  const fetchImpl: FetchLike = options.fetch ?? ((input, init) => globalThis.fetch(input, init));

  async function request<Answer>(
    method: "GET" | "POST",
    path: string,
    requestOptions: RequestOptions = {},
  ): Promise<Answer> {
    if (token === undefined || token === "") {
      throw new CookoutApiError({ code: "token_missing", message: TOKEN_MISSING_MESSAGE });
    }
    const search = new URLSearchParams();
    for (const [name, value] of Object.entries(requestOptions.query ?? {})) {
      if (value !== undefined) {
        search.set(name, String(value));
      }
    }
    const query = search.toString();
    const url = `${baseUrl}${path}${query === "" ? "" : `?${query}`}`;
    const init: RequestInit = {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        accept: "application/json",
      },
    };
    if (requestOptions.body !== undefined) {
      init.body = JSON.stringify(requestOptions.body);
    }

    let response: Response;
    try {
      response = await fetchImpl(url, init);
    } catch (error) {
      throw new CookoutApiError({
        code: "unreachable",
        message: `Could not reach the cookout board at ${baseUrl}: ${describeNetworkError(error)}`,
      });
    }

    let text = "";
    try {
      text = await response.text();
    } catch (error) {
      throw new CookoutApiError({
        code: "unreachable",
        message: `Could not read the cookout board's answer from ${baseUrl}: ${describeNetworkError(error)}`,
        status: response.status,
      });
    }

    let json: unknown;
    if (text !== "") {
      try {
        json = JSON.parse(text);
      } catch {
        json = undefined;
      }
    }

    if (!response.ok) {
      throw refusalFromResponse(method, path, response.status, json, text);
    }
    if (json === undefined) {
      throw new CookoutApiError({
        code: "bad_response",
        message: `${method} ${path} returned HTTP ${response.status} with a body that is not JSON.`,
        status: response.status,
      });
    }
    return json as Answer;
  }

  const channelPath = (channel: string, suffix: string): string =>
    `/v1/channels/${encodeURIComponent(channel)}${suffix}`;

  return {
    url: baseUrl,
    whoami: () => request<WhoamiResponse>("GET", "/v1/whoami"),
    listChannels: () => request<ListChannelsResponse>("GET", "/v1/channels"),
    listMessages: (channel, query = {}) =>
      request<ListMessagesResponse>("GET", channelPath(channel, "/messages"), { query: { limit: query.limit } }),
    getThread: (messageId) => request<ThreadResponse>("GET", `/v1/messages/${String(messageId)}/thread`),
    search: (query, searchOptions = {}) =>
      request<SearchResponse>("GET", "/v1/search", { query: { q: query, limit: searchOptions.limit } }),
    createMessage: (message) => {
      const body: Record<string, unknown> = { channel: message.channel, text: message.text };
      if (message.title !== undefined) {
        body.title = message.title;
      }
      if (message.replyTo !== undefined) {
        body.replyTo = message.replyTo;
      }
      if (message.close === true) {
        body.close = true;
      }
      if (message.seen !== undefined) {
        body.seen = message.seen;
      }
      return request<MessageResponse>("POST", "/v1/messages", { body });
    },
    listIdentities: () => request<ListIdentitiesResponse>("GET", "/v1/identities"),
    inbox: () => request<InboxResponse>("GET", "/v1/inbox"),
    ack: (messageId) => request<AckResponse>("POST", "/v1/ack", { body: { messageId } }),
  };
}
