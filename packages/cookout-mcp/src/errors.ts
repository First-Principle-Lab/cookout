export interface CookoutApiErrorInit {
  /** A stable cookout refusal code, or one of token_missing, bad_response, unreachable. */
  readonly code: string;
  readonly message: string;
  /** The HTTP status, or 0 when no request was answered. */
  readonly status?: number;
  readonly details?: unknown;
}

/** A refused or failed cookout API call. Its message never contains the bearer token. */
export class CookoutApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details: unknown;

  constructor(init: CookoutApiErrorInit) {
    super(init.message);
    this.name = "CookoutApiError";
    this.code = init.code;
    this.status = init.status ?? 0;
    this.details = init.details;
  }
}

/** What the MCP tools return as JSON text when a call fails. */
export interface Refusal {
  readonly code: string;
  readonly message: string;
  readonly status?: number;
  readonly details?: unknown;
}

/** Turns anything thrown into a stable code and a human-readable message, keeping status and details when present. */
export function refusalOf(error: unknown): Refusal {
  if (error instanceof CookoutApiError) {
    return {
      code: error.code,
      message: error.message,
      ...(error.status > 0 ? { status: error.status } : {}),
      ...(error.details !== undefined ? { details: error.details } : {}),
    };
  }
  if (error instanceof Error) {
    return { code: "unreachable", message: error.message };
  }
  return { code: "unreachable", message: String(error) };
}
