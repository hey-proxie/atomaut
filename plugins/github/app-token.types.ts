import type { GithubRole } from "./app-token-program.ts";

/**
 * What mints a token: the app, the file its private key is in (a path, never the key) and, when it has several, the installation to use.
 * `slug` is the app's URL name, which the minter never reads: it is what the wrapper answers `gh api user` with (`<slug>[bot]`, the login the app's
 * writes are authored as), because an installation token is refused `GET /user`. Absent, the wrapper answers nothing and the call goes through.
 */
export type AppIdentity = { appId: string, keyPath: string, installationId?: string, slug?: string };

/** An installation token and when it dies, in epoch seconds. */
export type InstallationToken = { token: string, expiresAt: number };

/** The reply `fetch` gives: its status, and the text of its body. */
export type Reply = { status: number, text: () => Promise<string>, headers?: { get: (name: string) => string | null } };

/** `fetch`, narrowed to what is used, so a test hands in a recorder and nothing reaches the network. */
export type Fetch = (url: string, init: { method: string, headers: Record<string, string> }) => Promise<Reply>;

/** The stage a mint stopped at, so a failure says whether the key, the app or the installation is wrong. */
export type MintStage = "key" | "installation" | "token";

/** Where a token came from: the cache, or a mint that was made for it. */
export type TokenSource = "cache" | "minted";

/** An installation token and where it came from. */
export type SourcedToken = InstallationToken & { source: TokenSource };

/** What an App's installation grants (A11-172): the permissions it holds by name (`statuses: "write"`), the App's slug, and the page where its owner changes and accepts them. */
export type InstallationGrant = { permissions: Record<string, string>, appSlug: string | null, htmlUrl: string | null };

/** `now` is in epoch SECONDS, the unit GitHub's `expires_at` and a JWT's `exp` use. */
export type AppTokenDependencies = {
  now?: () => number, fetch?: Fetch, readKey?: (path: string) => string, apiBase?: string,
};

/** The options of {@link appToken}: the role, its app, the cache directory and the seams. */
export type AppTokenOptions = {
  role: GithubRole, app: AppIdentity, cacheDirectory: string, dependencies?: AppTokenDependencies,
};

/** The options of {@link isTokenRefreshNeeded}: the role's cache directory, the role, the time and how much life the token must have left. */
export type TokenRefreshCheck = {
  cacheDirectory: string, role: GithubRole, now: number, marginSeconds?: number,
};

/** The options of {@link tokenAppMain}: the role, the environment that holds its App, and the seams. */
export type TokenAppOptions = { role: GithubRole; environment: Record<string, string | undefined>; dependencies: AppTokenDependencies };

/** The options of {@link printToken}: the role, its app, the cache directory and the seams. */
export type PrintTokenOptions = { role: GithubRole, app: AppIdentity, cacheDirectory: string, dependencies: AppTokenDependencies };

/** The options of {@link mintAndCache}: the cache file, the app, the seams and the time. */
export type MintAndCacheOptions = { path: string; app: AppIdentity; dependencies: AppTokenDependencies; now: number };

/** The options of an installation mint: the app, its key, the `fetch`, the clock and the API's base URL. */
export type MintInstallationOptions = {
  app: AppIdentity, privateKey: string, fetch: Fetch, now: number, apiBase?: string,
};

/** The token and expiry of a grant, as GitHub's reply carries them before they are checked. */
export type GrantReply = { token?: unknown, expires_at?: unknown };

/** The options of {@link appJwt}: the app's id, its private key and the time. */
export type JwtOptions = { appId: string, privateKey: string, now: number };

/** Reads the private key at a path. */
export type KeyReader = (path: string) => string;

/** The options of {@link installationFor}: the `fetch`, the JWT and the API's base URL. */
export type InstallationForOptions = { fetch: Fetch, jwt: string, apiBase: string };

/** One entry of the installations GitHub lists: its id, when it has one. */
export type InstallationListEntry = { id?: unknown };

/** The question a mode of the minter asks of an App. */
export type AppAsk = (app: AppIdentity) => Promise<unknown>;

/** Runs one answer of the minter. */
export type AnswerRun = () => Promise<unknown>;

/** The options of {@link ownerInstallation}: the organisation the App is looked for on. */
export type OwnerQuery = { owner: string };

/** The fields of an installation's reply that the owner question reads. */
export type OwnerReply = { id?: unknown, permissions?: unknown };

/** The options of {@link repositoriesWithoutInstallation}: the repositories asked about, each `owner/name`. */
export type ReposQuery = { repos: readonly string[] };

/** The field of an installation's reply that says it is suspended. */
export type SuspensionReply = { suspended_at?: unknown };

/** The options of {@link slugOfApp}: the JWT and the API's base URL. */
export type SlugOptions = { jwt: string, apiBase: string };

/** The field of GitHub's answer to `GET /app` that holds the App's slug. */
export type SlugReply = { slug?: unknown };

/** The options of {@link readIfThere}: the URL to read and the JWT. */
export type ReadIfThereOptions = { url: string, jwt: string };

/** The fields of an installation's reply that its permissions are read from. */
export type InstallationReply = { permissions?: unknown, app_slug?: unknown, html_url?: unknown };

/** An App with what signs a request as it: its private key, the `fetch` that sends it and the time (epoch seconds) the signature is made at. */
export type AsTheApp = { app: AppIdentity, privateKey: string, fetch: Fetch, now: number, apiBase?: string };

/** `absent` is a status that is an answer of its own: the request then reads as null. */
export type GithubRequest = { url: string, method: string, jwt: string, expect: number, stage: MintStage, absent?: number };

/** The options of {@link AppTokenFailure}: the error that caused it. */
export type FailureOptions = { cause?: unknown };

/** One question of the minter: the mode it was asked in, the role, the environment that holds the role's App, and the argument it was not given, or null. */
export type MinterQuery = Readonly<{ mode: string, role: string, env: Record<string, string | undefined>, needs: string | null }>;

/** The App's installation on one organisation, its id and the permissions it grants, or null when the App is not installed there; and the App's slug either way. */
export type OwnerInstallation = { appSlug: string, installation: { id: string, permissions: Record<string, string> } | null };

/** The repositories, of those asked about, that the App is not installed on or is suspended on; and the App's slug. */
export type RepositoryInstallations = { appSlug: string, missing: string[] };

/** A request a test's fake GitHub recorded: its URL, its method and the authorization it carried. */
export type RecordedCall = { url: string, method: string, authorization: string };

/** What a test's fake GitHub answers: the installations it lists, the status and token of a mint, how long the token lives, and whether the call fails. */
export type FakeGithubOptions = { installations?: number[], tokenStatus?: number, token?: string, lifetime?: number, reject?: boolean };

/** What a test's fake GitHub answers to an installation read: the installations it lists, the grant, and the status of the read. */
export type InstallationFakeOptions = { installations?: number[], permissions?: Record<string, string>, status?: number };

/** The root directory a test's host lives in: the directory of its workers' and leads' accounts. */
export type GhHostRoot = { root: string };
