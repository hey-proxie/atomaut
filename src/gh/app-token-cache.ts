/**
 * A core file imports no plugin's code, and the minter is a program that imports no core's.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { TokenRefreshRequest } from "./app-token-cache.types.ts";

/** A token with less than this left is replaced: the minter's own margin (`REFRESH_MARGIN_SECONDS` there). */
export const REFRESH_MARGIN_SECONDS = 300;

/**
 * The cache path for a role: beside the other roles', one file each, so a role's refresh never races another's.
 * @param cacheDirectory the directory the minter writes the role files into
 * @param role the role whose token file this is
 */
export const tokenPath = (cacheDirectory: string, role: string): string => join(cacheDirectory, `${role}.token`);

/**
 * Is the role's cached token missing, or with no more than `marginSeconds` left at `now` (epoch seconds)? The cache file is read here with the rest of the cache, so no other module reads it
 * or holds the token it contains. An unreadable cache is a miss; the mint that follows reports any real fault.
 * @param request the cache directory, the role, the clock and the margin
 * @param request.cacheDir the directory the role files are in
 * @param request.role the role whose token is asked after
 * @param request.now the time now, in epoch seconds
 * @param request.marginSeconds how many seconds must remain for a token to be kept
 */
export function isTokenRefreshNeeded({ cacheDir, role, now, marginSeconds = REFRESH_MARGIN_SECONDS }: TokenRefreshRequest): boolean {
  const expiresAt = cachedExpiry(cacheDir, role);
  return expiresAt === null || expiresAt - now <= marginSeconds;
}

function cachedExpiry(cacheDirectory: string, role: string): number | null {
  try {
    return expiryOf(readFileSync(tokenPath(cacheDirectory, role), "utf8"));
  } catch {
    return null;
  }
}

/**
 * When a cached token dies, in epoch seconds, or `null` for a file that is not the format: a torn or foreign file is a miss, never a token.
 * The minter writes this format too (`plugins/github/app-token.ts`), and `app-token-cache.test.ts` keeps the two equal.
 * @param text the contents of one role's token file
 */
export function expiryOf(text: string): number | null {
  const match = /^(\d{1,12}) (\S+)\n?$/.exec(text);
  return match === null ? null : Number(match[1]);
}
