import type { AppTokenDependencies } from "./cached-token.types.ts";
import type { AppIdentity } from "./jwt.types.ts";
import type { GithubRole } from "./roles.ts";

/** The options of {@link tokenAppMain}: the role, the environment that holds its App, and the seams. */
export type TokenAppOptions = { role: GithubRole; environment: Record<string, string | undefined>; dependencies: AppTokenDependencies };

/** The options of {@link printToken}: the role, its app, the cache directory and the seams. */
export type PrintTokenOptions = { role: GithubRole, app: AppIdentity, cacheDirectory: string, dependencies: AppTokenDependencies };
