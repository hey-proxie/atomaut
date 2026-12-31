import { AppTokenFailureError } from "./failure.ts";
import { callGithub, GITHUB_API, HTTP_CREATED, HTTP_OK } from "./github-api.ts";
import { signJwt } from "./jwt.ts";
import type { AppIdentity } from "./jwt.types.ts";
import type { GrantReply, InstallationForOptions, InstallationListEntry, MintInstallationOptions } from "./mint.types.ts";
import type { InstallationToken } from "./token-cache.types.ts";

/**
 * Trade the app's key for an installation token. NOT cached here: `appToken` is the one that keeps it.
 * @param options the app, its key, the `fetch` and the clock the request is made with
 * @param options.app the app to mint for
 * @param options.privateKey the app's private key
 * @param options.fetch sends the requests
 * @param options.now the time, in epoch seconds, the JWT is signed at
 * @param options.apiBase the GitHub API's base URL
 */
export async function mintInstallationToken({ app, privateKey, fetch, now, apiBase = GITHUB_API }: MintInstallationOptions): Promise<InstallationToken> {
  const jwt = signJwt(app, privateKey, now);
  const installation = await installationFor(app, { fetch, jwt, apiBase });
  const url = `${apiBase}/app/installations/${installation}/access_tokens`;
  const granted = await callGithub(fetch, { url, method: "POST", jwt, expect: HTTP_CREATED, stage: "token" }) as GrantReply;
  return tokenOfGrant(granted);
}

function tokenOfGrant(granted: GrantReply): InstallationToken {
  const expiresAt = typeof granted.expires_at === "string" ? Math.floor(Date.parse(granted.expires_at) / 1000) : NaN;
  if (typeof granted.token !== "string" || granted.token === "" || !Number.isFinite(expiresAt)) {
    throw new AppTokenFailureError("token", "the reply carried no token and expiry");
  }
  return { token: granted.token, expiresAt };
}

/**
 * The installation to mint for: the declared one, else the app's ONLY one. Two or none is refused, since a guess mints for the wrong organisation.
 * @param app the app whose installation is wanted
 * @param options the `fetch`, the JWT and the API's base URL
 * @param options.fetch sends the requests
 * @param options.jwt the app's JWT
 * @param options.apiBase the GitHub API's base URL
 */
export async function installationFor(app: AppIdentity, { fetch, jwt, apiBase }: InstallationForOptions): Promise<string> {
  if (app.installationId !== undefined) return app.installationId;
  const list = await callGithub(fetch, { url: `${apiBase}/app/installations?per_page=100`, method: "GET", jwt, expect: HTTP_OK, stage: "installation" });
  const ids = Array.isArray(list) ? list.map((entry) => (entry as InstallationListEntry)?.id).filter((id) => typeof id === "number") : [];
  if (ids.length !== 1) {
    throw new AppTokenFailureError("installation", `the app has ${ids.length} installations; declare \`installationId\` for the one to use`);
  }
  return String(ids[0]);
}
