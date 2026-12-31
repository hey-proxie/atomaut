import { AppTokenFailureError } from "./failure.ts";
import { callGithub, GITHUB_API, HTTP_NOT_FOUND, HTTP_OK } from "./github-api.ts";
import type { Fetch } from "./github-api.types.ts";
import type { AsTheApp, InstallationGrant, InstallationReply, OwnerInstallation, OwnerQuery, OwnerReply, ReadIfThereOptions, RepositoryInstallations, ReposQuery, SlugOptions, SlugReply, SuspensionReply } from "./installation-reads.types.ts";
import { signJwt } from "./jwt.ts";
import { installationFor } from "./mint.ts";
import type { MintInstallationOptions } from "./mint.types.ts";

/**
 * The permissions the App's installation holds, read with the App's JWT: `GET /app/installations/{id}` writes nothing and mints no token, so a doctor row can ask it as often as it likes. A permission
 * the owner changed but the organisation has not accepted is not in the answer, which is what a caller must act on.
 * @param options the app, its key, the `fetch`, the clock and the API's base URL
 * @param options.app the app whose installation is read
 * @param options.privateKey the app's private key
 * @param options.fetch sends the requests
 * @param options.now the time, in epoch seconds, the JWT is signed at
 * @param options.apiBase the GitHub API's base URL
 */
export async function installationGrant({ app, privateKey, fetch, now, apiBase = GITHUB_API }: MintInstallationOptions): Promise<InstallationGrant> {
  const jwt = signJwt(app, privateKey, now);
  const installation = await installationFor(app, { fetch, jwt, apiBase });
  const body = await callGithub(fetch, { url: `${apiBase}/app/installations/${installation}`, method: "GET", jwt, expect: HTTP_OK, stage: "installation" }) as InstallationReply;
  return { permissions: permissionsOf(body.permissions), appSlug: typeof body.app_slug === "string" ? body.app_slug : null, htmlUrl: typeof body.html_url === "string" ? body.html_url : null };
}

/** `permissions` as an installation's reply carries them, keeping each that is named with a level. */
function permissionsOf(permissions: unknown): Record<string, string> {
  if (typeof permissions !== "object" || permissions === null) return {};
  return Object.fromEntries(Object.entries(permissions).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}

/**
 * Where the App `app` is installed on the organisation `owner` (HEY-8). Its JWT, signed with `privateKey` at `now`, reads it through `fetch` from `apiBase`, so nothing is minted and nothing is written. THROWS when
 * GitHub answers neither the installation nor that there is none.
 */
export async function ownerInstallation({ app, privateKey, fetch, now, apiBase = GITHUB_API, owner }: AsTheApp & OwnerQuery): Promise<OwnerInstallation> {
  const jwt = signJwt(app, privateKey, now);
  const appSlug = await slugOfApp(fetch, { jwt, apiBase });
  const body = await readIfThere(fetch, { url: `${apiBase}/orgs/${owner}/installation`, jwt }) as OwnerReply | null;
  return { appSlug, installation: body === null ? null : { id: String(body.id), permissions: permissionsOf(body.permissions) } };
}

/**
 * Which of `repos` (`owner/name`) the App `app` is not installed on, or is suspended on (HEY-8), each asked by name, since an installation may hold some of an organisation's repositories and not others. Asked as
 * {@link ownerInstallation} asks, with `privateKey`, `fetch`, `now` and `apiBase`, and THROWS as it does.
 */
export async function repositoriesWithoutInstallation({ app, privateKey, fetch, now, apiBase = GITHUB_API, repos }: AsTheApp & ReposQuery): Promise<RepositoryInstallations> {
  const jwt = signJwt(app, privateKey, now);
  const appSlug = await slugOfApp(fetch, { jwt, apiBase });
  const installed = await Promise.all(repos.map((repository) => readIfThere(fetch, { url: `${apiBase}/repos/${repository}/installation`, jwt })));
  return { appSlug, missing: repos.filter((_, at) => !isInUse(installed[at])) };
}

/** Whether `installation`, as GitHub answered it or null, is there and not suspended: a suspended one is still answered. */
function isInUse(installation: unknown): boolean {
  return installation !== null && !(installation as SuspensionReply).suspended_at;
}

/** The App's own slug, the name its install page is under, read through `fetch` from `apiBase` as the App `jwt` signs for. */
async function slugOfApp(fetch: Fetch, { jwt, apiBase }: SlugOptions): Promise<string> {
  const app = await callGithub(fetch, { url: `${apiBase}/app`, method: "GET", jwt, expect: HTTP_OK, stage: "installation" }) as SlugReply;
  if (typeof app.slug !== "string") throw new AppTokenFailureError("installation", "GET /app answered no slug");
  return app.slug;
}

/**
 * What `GET url` answers through `fetch` as the App `jwt` signs for, or null for a 404: GitHub's way of saying the App is not installed there.
 * @param fetch sends the request
 * @param options the URL and the JWT
 * @param options.url the URL to read
 * @param options.jwt the App's JWT
 */
async function readIfThere(fetch: Fetch, { url, jwt }: ReadIfThereOptions): Promise<unknown> {
  return callGithub(fetch, { url, method: "GET", jwt, expect: HTTP_OK, stage: "installation", absent: HTTP_NOT_FOUND });
}
