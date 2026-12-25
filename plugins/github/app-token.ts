/**
 * module: the GitHub plugin's App-token minter (agent-org#4900, moved here by A11-160)
 *
 * #4900: A GITHUB APP'S INSTALLATION TOKEN, MINTED, CACHED AND REFRESHED BEFORE IT EXPIRES.
 *
 * Every session of a role shared one personal account's 5,000 points an hour and its secondary limit, so the gate and six workers could
 * starve each other (the tick ended 17 times in 30 minutes on `API rate limit already exceeded for user ID 328832207`). An installation token
 * of a GitHub App is a separate principal with its own pool. The wrapper (`wrapper/gh`) asks this file for a role's token and puts it in `GH_TOKEN`; this file
 * does the three things that need code: sign the app's JWT, trade it for an installation token, and keep the token where the next call finds it.
 *
 * WHICH ROLE USES WHICH APP is the code host block's `identity` setting (`package.json`'s manifest); `user-accounts` is the default and this file is not
 * reached for it. THIS FILE NEVER FALLS BACK: it prints a token or it fails naming the stage, and the wrapper that called it is the one
 * that goes back to today's account and records the incident, because only the wrapper knows which account that is.
 *
 * A token is a SECRET: it is written to stdout for the wrapper and to a mode-600 file in a mode-700 directory, and appears in no message
 * this file builds. The same holds for the key: its PATH may be named in a failure, never its bytes.
 *
 * A LEAF: `node:` modules only, and it is run as a program (`node app-token.ts <role>`), so it imports nothing of core. The app's id and key path come from the wrapper's
 * environment, rendered into it from the host file at install time, because importing the host file's reader resolves the project's checkout from
 * the working directory at import, and a minter that refused from `/tmp` would fall back to the shared account for a reason that has
 * nothing to do with the app. Core keeps a reader of the cache this file writes (`src/gh/app-token-cache.ts`: wake refreshes the reviewer's token before it dies) until the reviewer's
 * identity moves in here too (A11-160, step 3); `app-token-cache.test.ts` holds the two to one format.
 *
 * NO TOP-LEVEL `await`: a module graph that has one cannot be `require`d, and this file is in the code host plugin's, which core loads synchronously for row mode (`src/plugins/activate-host-sync.ts`).
 * `main` answers an exit code and never rejects, so the code is set when it settles.
 */
import { createSign } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import type { AnswerRun, AppAsk, AppIdentity, AppTokenDependencies, AppTokenOptions, AsTheApp, FailureOptions, Fetch, GithubRequest, GrantReply, InstallationForOptions, InstallationGrant, InstallationListEntry, InstallationReply, InstallationToken, JwtOptions, KeyReader, MinterQuery, MintAndCacheOptions, MintInstallationOptions, MintStage, OwnerInstallation, OwnerQuery, OwnerReply, PrintTokenOptions, ReadIfThereOptions, Reply, RepositoryInstallations, ReposQuery, SlugOptions, SlugReply, SourcedToken, SuspensionReply, TokenAppOptions, TokenRefreshCheck } from "./app-token.types.ts";

export const GITHUB_API = "https://api.github.com";
/** A token with less than this left is replaced: an hour-long token that dies under a `git push` already running is the failure this margin is for. */
export const REFRESH_MARGIN_SECONDS = 300;
/** GitHub refuses a JWT living past ten minutes; `iat` is set a minute back for the clock skew it also refuses. */
const JWT_LIFETIME_SECONDS = 540;
const JWT_BACKDATE_SECONDS = 60;
const REQUEST_TIMEOUT_MS = 15_000;
const SECRET_FILE_MODE = 0o600;
const SECRET_DIR_MODE = 0o700;
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_NOT_FOUND = 404;
const HTTP_FORBIDDEN = 403;
const HTTP_TOO_MANY = 429;
/** The shortest wait GitHub documents for a refusal that names no time (a secondary limit). */
export const UNTIMED_WAIT_MS = 60_000;
/** How a refusal for a rate limit is said, wherever one is met, until `untilMs` (epoch ms); {@link rateLimitedUntilIn} reads the time back. */
export const rateLimitedWords = (untilMs: number): string => `rate limited, retry after ${new Date(untilMs).toISOString().replace(/\.\d{3}Z$/, "Z")}`;
/** The time {@link rateLimitedWords} put in `text`, or null when it holds none. */
export const rateLimitedUntilIn = (text: string): string | null => /rate limited, retry after (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ)/.exec(text)?.[1] ?? null;

/**
 * The four callers of `gh` that may each hold their own GitHub App: the gate and scripts, the engineer sessions, the decision-holders and the
 * reviewer instances (a11ign/a11ign#5044: the reviewer's approvals are authored by the machine USER `a11ign-bot` until this role is an App). The host file's reader holds the same list
 * (`host-config.ts`'s `GITHUB_ROLES`): this file imports nothing of core, so `wrapper.test.ts` holds the two to one list.
 */
export const GITHUB_ROLES = Object.freeze(["scheduler", "workers", "managers", "reviewer"] as const);
export type GithubRole = typeof GITHUB_ROLES[number];

/** A failure that names WHERE it stopped, so the incident a wrapper records says whether the key, the app or the installation is wrong. */
export class AppTokenFailure extends Error {
  stage: MintStage;
  constructor(stage: MintStage, why: string, options?: FailureOptions) {
    super(`app token: ${stage}: ${why}`, options);
    this.name = "AppTokenFailure";
    this.stage = stage;
  }
}

const base64url = (input: Buffer | string) => Buffer.from(input).toString("base64url");

/**
 * The file's format, which the wrapper reads in shell: `<expiry epoch seconds> <token>`.
 * @param options the token and when it dies
 * @param options.token the installation token
 * @param options.expiresAt when it dies, in epoch seconds
 */
export const formatTokenFile = ({ token, expiresAt }: InstallationToken) => `${expiresAt} ${token}\n`;

/**
 * The cache path for a role: beside the other roles', one file each, so a role's refresh never races another's.
 * @param cacheDirectory the directory the cache is in
 * @param role the role whose token is cached
 */
export const tokenPath = (cacheDirectory: string, role: GithubRole) => join(cacheDirectory, `${role}.token`);

/**
 * Is the role's cached token missing, or with no more than `marginSeconds` left at `now` (epoch seconds)? A caller that refreshes ahead of a use
 * asks this, and the cache file is read here with the rest of the cache, so no other module reads it or holds the token it contains.
 * @param options the role's cache and the time the check is made at
 * @param options.cacheDirectory the directory the cache is in
 * @param options.role the role whose token is checked
 * @param options.now the time, in epoch seconds
 * @param options.marginSeconds how much life the token must have left
 */
export function isTokenRefreshNeeded({ cacheDirectory, role, now, marginSeconds = REFRESH_MARGIN_SECONDS }: TokenRefreshCheck): boolean {
  const cached = readCached(tokenPath(cacheDirectory, role));
  return cached === null || cached.expiresAt - now <= marginSeconds;
}

/**
 * The cached token in `path`, or `null` for an absent or unreadable file: a miss, since the mint that follows is the thing that reports a real fault.
 * @param path the role's cache file
 */
function readCached(path: string): InstallationToken | null {
  try {
    return parseTokenFile(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

/**
 * A cached token, or `null` for a file that is not the format: a torn or foreign file is a miss, never a token.
 * @param text the file's text
 */
export function parseTokenFile(text: string): InstallationToken | null {
  const match = /^(\d{1,12}) (\S+)\n?$/.exec(text);
  return match === null ? null : { expiresAt: Number(match[1]), token: match[2] };
}

/**
 * `node app-token.ts <role>`: print the role's token and exit 0, or say why not on stderr and exit 1. The wrapper runs it only for a role
 * `host.json` declares `github-apps`, handing the app in `A11Y_APP_ID`, `A11Y_APP_KEY_PATH` and `A11Y_APP_INSTALLATION_ID` (optional) and the
 * cache directory in `A11Y_APP_TOKEN_DIR`; any of the first two or the directory missing is exit 2, never a mint for something nobody configured.
 * @param argv the subcommand, or the role
 * @param environment the environment the wrapper set
 * @param dependencies the seams a test hands in
 */
export async function main(argv: string[], environment: Record<string, string | undefined>, dependencies: AppTokenDependencies = {}): Promise<number> {
  if (argv[0] === "permissions") return permissionsMain(argv.slice(1), environment, dependencies);
  if (argv[0] === "installation") return ownerInstallationMain(argv.slice(1), environment, dependencies);
  if (argv[0] === "installed") return installedMain(argv.slice(1), environment, dependencies);
  return tokenMain(argv, environment, dependencies);
}

async function tokenMain(argv: string[], environment: Record<string, string | undefined>, dependencies: AppTokenDependencies): Promise<number> {
  const role = argv[0] as GithubRole;
  if (!(GITHUB_ROLES as readonly string[]).includes(role)) {
    console.error(`app token: usage: app-token.ts <${GITHUB_ROLES.join("|")}>`);
    return 2;
  }
  return tokenAppMain({ role, environment, dependencies });
}

async function tokenAppMain({ role, environment, dependencies }: TokenAppOptions): Promise<number> {
  const { A11Y_APP_ID: appId, A11Y_APP_KEY_PATH: keyPath, A11Y_APP_TOKEN_DIR: cacheDirectory, A11Y_APP_INSTALLATION_ID: installationId } = environment;
  if (!appId || !keyPath || !cacheDirectory) {
    console.error("app token: A11Y_APP_ID, A11Y_APP_KEY_PATH and A11Y_APP_TOKEN_DIR must all be set; the wrapper sets them from the host's declaration");
    return 2;
  }
  const app = { appId, keyPath, ...(installationId ? { installationId } : {}) };
  return printToken({ role, app, cacheDirectory, dependencies });
}

/** Prints the token `appToken` answers for `role`, `app`, `cacheDirectory` and `dependencies`, and answers 0, or says why not on stderr and answers 1. */
async function printToken({ role, app, cacheDirectory, dependencies }: PrintTokenOptions): Promise<number> {
  try {
    process.stdout.write(await tokenTextOf({ role, app, cacheDirectory, dependencies }));
    return 0;
  } catch (error) {
    console.error(Error.isError(error) ? error.message : String(error));
    return 1;
  }
}

/** The token `appToken` answers for `options`: only the token itself. */
async function tokenTextOf(options: PrintTokenOptions): Promise<string> {
  const minted = await appToken(options);
  return minted.token;
}

/**
 * The role's token: the cached one while it has more than `REFRESH_MARGIN_SECONDS` left, else a freshly minted one, which is cached. The
 * key is read only on a mint, so a cache hit touches nothing but the one file. `source` says which, for a caller that records it.
 * @param options the role, its app, the cache directory and the seams
 * @param options.role the role whose token is wanted
 * @param options.app the app that mints it
 * @param options.cacheDirectory the directory the cache is in
 * @param options.dependencies the seams a test hands in
 */
export async function appToken({ role, app, cacheDirectory, dependencies = {} }: AppTokenOptions): Promise<SourcedToken> {
  const now = (dependencies.now ?? (() => Math.floor(Date.now() / 1000)))();
  const path = tokenPath(cacheDirectory, role);
  const cached = readCached(path);
  if (cached !== null && cached.expiresAt - now > REFRESH_MARGIN_SECONDS) return { ...cached, source: "cache" };
  const minted = await mintAndCache({ path, app, dependencies, now });
  return { ...minted, source: "minted" };
}

async function mintAndCache({ path, app, dependencies, now }: MintAndCacheOptions): Promise<InstallationToken> {
  const readKey = dependencies.readKey ?? ((keyPath: string) => readFileSync(keyPath, "utf8"));
  const privateKey = readPrivateKey(readKey, app.keyPath);
  const fetch = dependencies.fetch ?? ((url, init) => globalThis.fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }));
  const minted = await mintInstallationToken({ app, privateKey, fetch, now, apiBase: dependencies.apiBase });
  writeSecret(path, formatTokenFile(minted));
  return minted;
}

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
    throw new AppTokenFailure("token", "the reply carried no token and expiry");
  }
  return { token: granted.token, expiresAt };
}

/** The JWT of `app` signed with `privateKey` at `now`, or a failure at the `key` stage naming the key's path when it cannot sign. */
function signJwt(app: AppIdentity, privateKey: string, now: number): string {
  try {
    return appJwt({ appId: app.appId, privateKey, now });
  } catch (error) {
    throw new AppTokenFailure("key", `${app.keyPath} is not a private key that can sign`, { cause: error });
  }
}

/**
 * The app's RS256 JWT, which authenticates it (not an installation) for the two calls that trade it for a token.
 * @param options the app, its key and the time
 * @param options.appId the app's id
 * @param options.privateKey the app's private key
 * @param options.now the time, in epoch seconds
 */
export function appJwt({ appId, privateKey, now }: JwtOptions): string {
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64url(JSON.stringify({ iat: now - JWT_BACKDATE_SECONDS, exp: now + JWT_LIFETIME_SECONDS, iss: appId }));
  const signature = createSign("RSA-SHA256").update(`${header}.${claims}`).sign(privateKey);
  return `${header}.${claims}.${base64url(signature)}`;
}

/** The key `readKey` reads at `keyPath`, or a failure at the `key` stage naming the path when it cannot be read. */
function readPrivateKey(readKey: KeyReader, keyPath: string): string {
  try {
    return readKey(keyPath);
  } catch (error) {
    throw new AppTokenFailure("key", `${keyPath} cannot be read`, { cause: error });
  }
}

async function callGithub(fetch: Fetch, request: GithubRequest) {
  const { url, method, expect, stage } = request;
  const reply = await sendRequest(fetch, request);
  const body = await reply.text();
  if (reply.status === request.absent) return null;
  if (reply.status !== expect) {
    const when = isRateLimited(reply, body) ? `${rateLimitedWords(retryTime(reply))}: ` : "";
    throw new AppTokenFailure(stage, `${when}${method} ${new URL(url).pathname} answered ${reply.status}: ${body.slice(0, 200)}`);
  }
  return parseJson(body, request);
}

/** Whether the refused `reply` of `body` is a rate limit: a 429, any status that says so, or a 403 with nothing left. The failure keeps GitHub's own words beside the time, since the wrapper's retry queue reads them. */
const isRateLimited = (reply: Reply, body: string): boolean =>
  reply.status === HTTP_TOO_MANY || /rate limit/i.test(body) || (reply.status === HTTP_FORBIDDEN && reply.headers?.get("x-ratelimit-remaining") === "0");

/** When a rate-limited `reply` says to ask again, in epoch ms: after its `retry-after` seconds, else at its `x-ratelimit-reset`, else in {@link UNTIMED_WAIT_MS}. */
function retryTime(reply: Reply): number {
  const [after, reset] = ["retry-after", "x-ratelimit-reset"].map((name) => Number(reply.headers?.get(name) ?? Number.NaN) * 1000);
  if (Number.isFinite(after)) return Date.now() + after;
  return Number.isFinite(reset) ? reset : Date.now() + UNTIMED_WAIT_MS;
}

/** The reply `fetch` gets for the `url` and `method` of a request signed with `jwt`, or a failure at its `stage` when nothing answers. */
async function sendRequest(fetch: Fetch, { url, method, jwt, stage }: GithubRequest): Promise<Reply> {
  try {
    return await fetch(url, { method, headers: { authorization: `Bearer ${jwt}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" } });
  } catch (error) {
    throw new AppTokenFailure(stage, `${method} ${new URL(url).pathname} did not answer`, { cause: error });
  }
}

/** `body` parsed as JSON, or a failure at the `stage` of the request to `url` by `method` when it is not JSON. */
function parseJson(body: string, { url, method, stage }: GithubRequest): unknown {
  try {
    return JSON.parse(body) as unknown;
  } catch (error) {
    throw new AppTokenFailure(stage, `${method} ${new URL(url).pathname} answered something that is not JSON`, { cause: error });
  }
}

/**
 * The installation to mint for: the declared one, else the app's ONLY one. Two or none is refused, since a guess mints for the wrong organisation.
 * @param app the app whose installation is wanted
 * @param options the `fetch`, the JWT and the API's base URL
 * @param options.fetch sends the requests
 * @param options.jwt the app's JWT
 * @param options.apiBase the GitHub API's base URL
 */
async function installationFor(app: AppIdentity, { fetch, jwt, apiBase }: InstallationForOptions): Promise<string> {
  if (app.installationId !== undefined) return app.installationId;
  const list = await callGithub(fetch, { url: `${apiBase}/app/installations?per_page=100`, method: "GET", jwt, expect: HTTP_OK, stage: "installation" });
  const ids = Array.isArray(list) ? list.map((entry) => (entry as InstallationListEntry)?.id).filter((id) => typeof id === "number") : [];
  if (ids.length !== 1) {
    throw new AppTokenFailure("installation", `the app has ${ids.length} installations; declare \`installationId\` for the one to use`);
  }
  return String(ids[0]);
}

/**
 * Atomic (rename), so a call reading while another writes sees the old file or the new one and never half of either.
 * @param path the file to write
 * @param text what it holds
 */
function writeSecret(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true, mode: SECRET_DIR_MODE });
  const scratch = `${path}.${process.pid}`;
  writeFileSync(scratch, text, { mode: SECRET_FILE_MODE });
  renameSync(scratch, path);
}

/**
 * `node app-token.ts permissions <role>`: print the permissions of the role's App installation as JSON (`{ "permissions": {...}, "appSlug": ..., "htmlUrl": ... }`) and exit 0, or say why not on stderr and exit 1 (A11-172).
 * `argv` holds the role. It takes the same environment `environment` as a mint and needs no cache directory, since it mints no token. Run as a program so the key is read here (through `dependencies`) and never in doctor's process.
 */
export async function permissionsMain(argv: string[], environment: Record<string, string | undefined>, dependencies: AppTokenDependencies): Promise<number> {
  return queryMain({ mode: "permissions", role: argv[0], env: environment }, (app) => readGrant(app, dependencies));
}

/**
 * `node app-token.ts installation <role> <organisation>`, both in `argv`: print where the role's App is installed on the organisation, as JSON ({@link OwnerInstallation}), and exit 0, or say why not on stderr and
 * exit 1 (HEY-8). `environment` and `dependencies` are {@link permissionsMain}'s.
 */
async function ownerInstallationMain(argv: string[], environment: Record<string, string | undefined>, dependencies: AppTokenDependencies): Promise<number> {
  const [role, owner] = argv;
  return queryMain({ mode: "installation", role, env: environment, needs: owner === undefined ? "<organisation>" : null }, (app) => ownerInstallation({ ...signedBy(app, dependencies), owner }));
}

/**
 * `node app-token.ts installed <role> <owner/name>...`, all in `argv`: print which of the repositories the role's App is not installed on, as JSON ({@link RepositoryInstallations}), and exit 0, or say why not on
 * stderr and exit 1 (HEY-8). `environment` and `dependencies` are {@link permissionsMain}'s.
 */
async function installedMain(argv: string[], environment: Record<string, string | undefined>, dependencies: AppTokenDependencies): Promise<number> {
  const [role, ...repos] = argv;
  return queryMain({ mode: "installed", role, env: environment, needs: repos.length === 0 ? "<owner/name>..." : null }, (app) => repositoriesWithoutInstallation({ ...signedBy(app, dependencies), repos }));
}

/** Prints what `ask` answers of the App `environment` names, as JSON, and answers 0; 2 for a question asked wrong (`mode`, `role`, `needs`), and 1, saying why on stderr, for one GitHub or the key refused. */
async function queryMain({ mode, role, env: environment, needs = null }: MinterQuery, ask: AppAsk): Promise<number> {
  if (needs !== null || !(GITHUB_ROLES as readonly string[]).includes(role)) {
    console.error(`app token: usage: app-token.ts ${mode} <${GITHUB_ROLES.join("|")}>${needs === null ? "" : ` ${needs}`}`);
    return 2;
  }
  const { A11Y_APP_ID: appId, A11Y_APP_KEY_PATH: keyPath, A11Y_APP_INSTALLATION_ID: installationId } = environment;
  if (!appId || !keyPath) {
    console.error("app token: A11Y_APP_ID and A11Y_APP_KEY_PATH must both be set; doctor sets them from the host's declaration");
    return 2;
  }
  return printAnswer(() => ask({ appId, keyPath, ...(installationId ? { installationId } : {}) }));
}

/** Prints what `answer` answers as JSON and answers 0, or says why not on stderr and answers 1. */
async function printAnswer(answer: AnswerRun): Promise<number> {
  try {
    process.stdout.write(JSON.stringify(await answer()));
    return 0;
  } catch (error) {
    console.error(Error.isError(error) ? error.message : String(error));
    return 1;
  }
}

/** The grant of `app`'s installation, read with a key read through `dependencies`. */
async function readGrant(app: AppIdentity, dependencies: AppTokenDependencies): Promise<InstallationGrant> {
  return installationGrant(signedBy(app, dependencies));
}

/** What a question of GitHub as the App `app` itself is asked with: the key read through `dependencies` (the default reads the file at the app's key path), and the `fetch` and clock they give. */
function signedBy(app: AppIdentity, dependencies: AppTokenDependencies): AsTheApp {
  const readKey = dependencies.readKey ?? ((path: string) => readFileSync(path, "utf8"));
  const privateKey = readPrivateKey(readKey, app.keyPath);
  const fetch = dependencies.fetch ?? ((url, init) => globalThis.fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }));
  const now = (dependencies.now ?? (() => Math.floor(Date.now() / 1000)))();
  return { app, privateKey, fetch, now, apiBase: dependencies.apiBase };
}

/**
 * Where the App `app` is installed on the organisation `owner` (HEY-8). Its JWT, signed with `privateKey` at `now`, reads it through `fetch` from `apiBase`, so nothing is minted and nothing is written. THROWS when
 * GitHub answers neither the installation nor that there is none.
 */
async function ownerInstallation({ app, privateKey, fetch, now, apiBase = GITHUB_API, owner }: AsTheApp & OwnerQuery): Promise<OwnerInstallation> {
  const jwt = signJwt(app, privateKey, now);
  const appSlug = await slugOfApp(fetch, { jwt, apiBase });
  const body = await readIfThere(fetch, { url: `${apiBase}/orgs/${owner}/installation`, jwt }) as OwnerReply | null;
  return { appSlug, installation: body === null ? null : { id: String(body.id), permissions: permissionsOf(body.permissions) } };
}

/** `permissions` as an installation's reply carries them, keeping each that is named with a level. */
function permissionsOf(permissions: unknown): Record<string, string> {
  if (typeof permissions !== "object" || permissions === null) return {};
  return Object.fromEntries(Object.entries(permissions).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}

/**
 * Which of `repos` (`owner/name`) the App `app` is not installed on, or is suspended on (HEY-8), each asked by name, since an installation may hold some of an organisation's repositories and not others. Asked as
 * {@link ownerInstallation} asks, with `privateKey`, `fetch`, `now` and `apiBase`, and THROWS as it does.
 */
async function repositoriesWithoutInstallation({ app, privateKey, fetch, now, apiBase = GITHUB_API, repos }: AsTheApp & ReposQuery): Promise<RepositoryInstallations> {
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
  if (typeof app.slug !== "string") throw new AppTokenFailure("installation", "GET /app answered no slug");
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

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  void main(process.argv.slice(2), process.env).then((code) => { process.exitCode = code; });
}
