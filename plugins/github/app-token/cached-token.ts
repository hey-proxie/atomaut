import { readFileSync } from "node:fs";

import type { AppTokenOptions, MintAndCacheOptions, SourcedToken } from "./cached-token.types.ts";
import { REQUEST_TIMEOUT_MS } from "./github-api.ts";
import { readPrivateKey } from "./jwt.ts";
import { mintInstallationToken } from "./mint.ts";
import { formatTokenFile, readCached, REFRESH_MARGIN_SECONDS, tokenPath, writeSecret } from "./token-cache.ts";
import type { InstallationToken } from "./token-cache.types.ts";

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
