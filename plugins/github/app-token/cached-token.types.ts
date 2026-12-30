import type { Fetch } from "./github-api.types.ts";
import type { AppIdentity } from "./jwt.types.ts";
import type { GithubRole } from "./roles.ts";
import type { InstallationToken } from "./token-cache.types.ts";

/** Where a token came from: the cache, or a mint that was made for it. */
export type TokenSource = "cache" | "minted";

/** An installation token and where it came from. */
export type SourcedToken = InstallationToken & { source: TokenSource };

/** `now` is in epoch SECONDS, the unit GitHub's `expires_at` and a JWT's `exp` use. */
export type AppTokenDependencies = {
  now?: () => number, fetch?: Fetch, readKey?: (path: string) => string, apiBase?: string,
};

/** The options of {@link appToken}: the role, its app, the cache directory and the seams. */
export type AppTokenOptions = {
  role: GithubRole, app: AppIdentity, cacheDirectory: string, dependencies?: AppTokenDependencies,
};

/** The options of {@link mintAndCache}: the cache file, the app, the seams and the time. */
export type MintAndCacheOptions = { path: string; app: AppIdentity; dependencies: AppTokenDependencies; now: number };
