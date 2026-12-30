// @ts-check
/** The reviewer's token, minted into the tree before its pane opens, so the reviewer reads it and never the key. */

import { mkdirSync, mkdtempSync, renameSync,rmSync } from "node:fs";
import { join } from "node:path";

import type { AppIdentity } from "../../../host/host-config.ts";
import { realExecAsync } from "../../../plugins/programs/real-seams.ts";
import { APP_TOKEN_MINT_TIMEOUT_MS,APP_TOKEN_SCRIPT, reviewerTokenDirectory } from "../reviewer-environment.ts";
import type { ReviewerApp } from "../reviewer-environment.types.ts";
import type { TreeTokenMinter } from "../reviewer-start-async.types.ts";
import { isTokenStale, mintEnvironment, mintRefusal,tokenCacheRefusal } from "../reviewer-start-steps.ts";
import { exactly } from "./real-programs.ts";
import type { TokenMintRequest, TokenOptions, TokenRefreshRequest, TokenScratchRequest } from "./token.types.ts";

/** The mint for a reviewer's token in `tree`: {@link ensureReviewerTokenAsync}, or the reason it cannot be asked when the app is unknown.
 *
 * @param app the reviewer's app identity, or the reason it is unknown
 */
export function reviewerTokenMinterAsync(app: ReviewerApp): TreeTokenMinter {
  return async (tree) => ("unknown" in app ? app.unknown : await ensureReviewerTokenAsync(tree, app.app));
}

/**
 * Make sure the reviewer's token in `tree` lasts past `REVIEWER_TOKEN_REFRESH_SECONDS`, minting one when it does not. The minter writes into a
 * SCRATCH directory that is renamed over the token only when it succeeds, so a failed refresh keeps the token there is. Its key is passed to the
 * minter's environment and to nothing else (the mint is given that environment and none of this process's): the reviewer's environment names the token directory and never the key.
 * A filesystem failure in the cache (a checkout that is a file, a read-only disk) is a named reason too, not a rejection: the start must not die on it.
 *
 * @param tree the review tree the token is for
 * @param app the app the token is minted for, or null when there is none
 * @param options the clock and the mint script, both with defaults
 * @param options.now the time in milliseconds the token's age is checked against
 * @param options.script the script that mints the token, run with node
 * @returns `null` when the token is good (or there is no app to mint for), else the reason it is not.
 */
export async function ensureReviewerTokenAsync(tree: string, app: AppIdentity | null, { now = Date.now(), script = APP_TOKEN_SCRIPT }: TokenOptions = {}): Promise<string | null> {
  if (app === null) return null;
  const directory = reviewerTokenDirectory(tree);
  return tokenOrRefusalAsync({ dir: directory, app, now, script });
}

async function tokenOrRefusalAsync({ dir, app, now, script }: TokenRefreshRequest): Promise<string | null> {
  try {
    return await refreshTokenAsync({ dir, app, now, script });
  } catch (error) {
    return tokenCacheRefusal(dir, error);
  }
}

async function refreshTokenAsync({ dir, app, now, script }: TokenRefreshRequest): Promise<string | null> {
  if (!isTokenStale(dir, now)) return null;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return await mintTokenInto({ dir, app, script });
}

async function mintTokenInto({ dir, app, script }: TokenMintRequest): Promise<string | null> {
  const scratch = mkdtempSync(join(dir, "mint-"));
  try {
    return await mintIntoScratchAsync({ dir, app, script, scratch });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

async function mintIntoScratchAsync({ dir, app, script, scratch }: TokenScratchRequest): Promise<string | null> {
  const minted = await realExecAsync(process.execPath, [script, "reviewer"], { timeoutMs: APP_TOKEN_MINT_TIMEOUT_MS, ...exactly(mintEnvironment(app, scratch)) });
  if (minted.status !== 0) return mintRefusal(minted.stderr || "no reason was given");
  renameSync(join(scratch, "reviewer.token"), join(dir, "reviewer.token"));
  return null;
}
