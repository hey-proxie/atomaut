import type { Fetch } from "./github-api.types.ts";
import type { AppIdentity } from "./jwt.types.ts";

/** The options of an installation mint: the app, its key, the `fetch`, the clock and the API's base URL. */
export type MintInstallationOptions = {
  app: AppIdentity, privateKey: string, fetch: Fetch, now: number, apiBase?: string,
};

/** The token and expiry of a grant, as GitHub's reply carries them before they are checked. */
export type GrantReply = { token?: unknown, expires_at?: unknown };

/** The options of {@link installationFor}: the `fetch`, the JWT and the API's base URL. */
export type InstallationForOptions = { fetch: Fetch, jwt: string, apiBase: string };

/** One entry of the installations GitHub lists: its id, when it has one. */
export type InstallationListEntry = { id?: unknown };
