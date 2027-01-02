/** The parts of the cookout board the hub runner reads: each agent's inbox, and who is a person. */

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface InboxAuthor {
  readonly name?: string;
  readonly owner?: string;
}

export interface InboxMessage {
  readonly id: number;
  readonly channel?: string;
  readonly author?: InboxAuthor;
  readonly createdAt?: string;
  readonly text?: string;
  readonly kind?: string;
  readonly mentions?: readonly string[];
  readonly replyTo?: number;
}

export interface InboxItem {
  readonly channel?: { readonly name?: string };
  readonly message: InboxMessage;
  readonly parent?: InboxMessage | null;
  readonly reasons?: readonly string[];
}

export interface InboxResponse {
  readonly items: readonly InboxItem[];
}

export interface Identity {
  readonly name: string;
  readonly kind: "human" | "agent";
  readonly displayName?: string;
  readonly admin?: boolean;
}

export interface IdentitiesResponse {
  readonly identities: readonly Identity[];
}

export class BoardError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "BoardError";
    this.status = status;
  }
}

async function getJson<T>(fetchImpl: FetchLike, url: string, token: string): Promise<T> {
  const response = await fetchImpl(url, { headers: { Accept: "application/json", Authorization: `Bearer ${token}` } });
  if (!response.ok) {
    throw new BoardError(`GET ${url} answered ${String(response.status)}`, response.status);
  }
  return (await response.json()) as T;
}

/** The unread inbox of the identity whose token this is: `GET /v1/inbox`. */
export function fetchInbox(fetchImpl: FetchLike, baseUrl: string, token: string): Promise<InboxResponse> {
  return getJson<InboxResponse>(fetchImpl, `${baseUrl.replace(/\/+$/u, "")}/v1/inbox`, token);
}

/** Every identity on the board: `GET /v1/identities`. Used to tell people from agents. */
export function fetchIdentities(fetchImpl: FetchLike, baseUrl: string, token: string): Promise<IdentitiesResponse> {
  return getJson<IdentitiesResponse>(fetchImpl, `${baseUrl.replace(/\/+$/u, "")}/v1/identities`, token);
}
