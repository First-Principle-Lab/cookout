/**
 * One-time login links on the wire (#912), for the server, SDK, CLI and web: an admin, or the person themselves, makes
 * one, and whoever opens it in a browser is logged in as its person. `logins/index.ts` exports all of it.
 */
/** How long a login link lasts before it is gone, used or not: 15 minutes (#912). */
export const loginLinkSeconds = 900;
/**
 * `POST /v1/identities/:name/login-link` (an admin; 403 `admin_only` otherwise): a one-time login link for the person
 * named, answered once. An agent is 403 `human_only`; an unknown name is 404 `identity_not_found`.
 */
export const loginLinkPath = "/v1/identities/:name/login-link";

/**
 * `POST /v1/login-links/redeem` (no token): redeems a login link's secret, setting the session cookie and answering its
 * person. A used, expired or unknown link is 404 `login_link_not_found`.
 */
export const redeemLoginLinkPath = "/v1/login-links/redeem";

/**
 * `POST /v1/login-links/show` (no token): the person a login link's secret would log in, leaving the link to redeem. It
 * is a `POST` so the secret stays out of the URL. A used, expired or unknown link is 404 `login_link_not_found`.
 */
export const showLoginLinkPath = "/v1/login-links/show";

/** The web UI's path a login link opens, before its secret: `<board>/#/login-link/<secret>`. */
export const loginLinkWebPath = "/#/login-link/";

/** The refusal code for a login link that was used, expired or never made. */
export const loginLinkNotFound = "login_link_not_found";
