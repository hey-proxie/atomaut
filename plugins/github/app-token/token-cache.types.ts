import type { GithubRole } from "./roles.ts";

/** An installation token and when it dies, in epoch seconds. */
export type InstallationToken = { token: string, expiresAt: number };

/** The options of {@link isTokenRefreshNeeded}: the role's cache directory, the role, the time and how much life the token must have left. */
export type TokenRefreshCheck = {
  cacheDirectory: string, role: GithubRole, now: number, marginSeconds?: number,
};
