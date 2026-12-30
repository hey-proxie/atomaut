import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { GithubRole } from "./roles.ts";
import type { InstallationToken, TokenRefreshCheck } from "./token-cache.types.ts";

/** A token with less than this left is replaced: an hour-long token that dies under a `git push` already running is the failure this margin is for. */
export const REFRESH_MARGIN_SECONDS = 300;

const SECRET_FILE_MODE = 0o600;
const SECRET_DIR_MODE = 0o700;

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
export function readCached(path: string): InstallationToken | null {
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
 * Atomic (rename), so a call reading while another writes sees the old file or the new one and never half of either.
 * @param path the file to write
 * @param text what it holds
 */
export function writeSecret(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true, mode: SECRET_DIR_MODE });
  const scratch = `${path}.${process.pid}`;
  writeFileSync(scratch, text, { mode: SECRET_FILE_MODE });
  renameSync(scratch, path);
}
