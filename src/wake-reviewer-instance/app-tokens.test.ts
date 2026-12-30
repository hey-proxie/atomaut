/**
 * #1348: the reviewer's GitHub App token, minted into its checkout before the pane opens and refreshed on every tick.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import type { homeHostConfig } from "../host/host-config.ts";
import { answeringPrograms } from "../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { temporaryDirectoryForFile } from "../lib/temporary-fixture.ts";
import { REVIEWER_TOKEN_REFRESH_SECONDS, reviewerAppOf } from "../ticket-mode/reviewer-gate/reviewer-environment.ts";
import { ensureReviewerTokenAsync, reviewerTokenMinterAsync } from "../ticket-mode/reviewer-gate/reviewer-start-async/token.ts";
import { APP, NOW_MS } from "./app-tokens.test.support.ts";
import type { StubMinterOptions } from "./app-tokens.types.ts";

const EXPIRES_IN = (seconds: number) => `${NOW_MS / 1000 + seconds} old-token\n`;

/**
 * A minter stand-in that answers in this process: records the key PATH it was handed (never a key), and writes a one-hour token into the directory it is given.
 * Its `script` is never written, and `ensure` fails for a program the stand-in does not know.
 * @param directory the directory the script path is in
 * @param options the stand-in's behaviour
 * @param options.fail make the stand-in refuse to mint
 */
function stubMinter(directory: string, { fail = false }: StubMinterOptions = {}) {
  const script = join(directory, "mint.mjs");
  const keys: string[] = [];
  const minter: StandIn = ({ args: commandArguments, env }) => {
    if (commandArguments[0] !== script) return undefined;
    keys.push(String(env.A11Y_APP_KEY_PATH));
    if (fail) return { status: 1, stderr: "app token: key: stub refusal\n" };
    writeFileSync(join(String(env.A11Y_APP_TOKEN_DIR), "reviewer.token"), `${NOW_MS / 1000 + 3600} minted-token\n`);
    return {};
  };
  const ensure = (tree: string, app: Parameters<typeof ensureReviewerTokenAsync>[1]) => answeringPrograms(minter, () => ensureReviewerTokenAsync(tree, app, { now: NOW_MS, script }));
  return { ensure, calls: () => keys };
}

/**
 * A scratch directory holding a checkout whose app-token cache directory exists: the arrange of the token cases.
 * @param prefix the prefix of the scratch directory's name
 */
function tokenCacheIn(prefix: string) {
  const directory = temporaryDirectoryForFile(prefix);
  const tree = join(directory, "tree");
  const tokens = join(tree, "node_modules/.cache/app-tokens");
  mkdirSync(tokens, { recursive: true });
  return { directory, tree, tokens };
}

test("#1348 (2b): a token with more than the refresh margin left is KEPT -- no mint -- and a stale one is replaced", async () => {
  const { directory, tree, tokens } = tokenCacheIn("reviewer-token-keep-");
  const stub = stubMinter(directory);
  writeFileSync(join(tokens, "reviewer.token"), EXPIRES_IN(REVIEWER_TOKEN_REFRESH_SECONDS + 60));
  assert.equal(await stub.ensure(tree, APP), null);
  assert.equal(readFileSync(join(tokens, "reviewer.token"), "utf8"), EXPIRES_IN(REVIEWER_TOKEN_REFRESH_SECONDS + 60));
  assert.deepEqual(stub.calls(), [], "no mint for a token that is good");
  writeFileSync(join(tokens, "reviewer.token"), EXPIRES_IN(REVIEWER_TOKEN_REFRESH_SECONDS - 60));
  assert.equal(await stub.ensure(tree, APP), null);
  assert.equal(readFileSync(join(tokens, "reviewer.token"), "utf8"), `${NOW_MS / 1000 + 3600} minted-token\n`, "a stale token is replaced");
  assert.equal(stub.calls().length, 1);
});

test("#1348 (2c): a FAILED refresh keeps the token that is there, and says why", async () => {
  const { directory, tree, tokens } = tokenCacheIn("reviewer-token-fail-");
  writeFileSync(join(tokens, "reviewer.token"), EXPIRES_IN(10));
  const why = await stubMinter(directory, { fail: true }).ensure(tree, APP);
  assert.match(why ?? "", /could not be minted: .*stub refusal/);
  assert.equal(readFileSync(join(tokens, "reviewer.token"), "utf8"), EXPIRES_IN(10), "the old token is not overwritten by a failure");
  assert.deepEqual(readdirSync(tokens), ["reviewer.token"], "and the scratch directory is removed");
});

test("#1348 (2e): a cache that cannot be written is a NAMED refusal, not a throw: a checkout that is a file mints nothing and the tick goes on", async () => {
  const directory = temporaryDirectoryForFile("reviewer-token-enotdir-");
  const tree = join(directory, "tree");
  writeFileSync(tree, "not a checkout\n");
  const stub = stubMinter(directory);
  const why = await stub.ensure(tree, APP);
  assert.match(why ?? "", /could not be refreshed: .*ENOTDIR/);
  assert.deepEqual(stub.calls(), [], "the minter is never asked when the cache cannot be made");
  assert.equal(readFileSync(tree, "utf8"), "not a checkout\n", "and the checkout file is left as it was");
});

test("#1348 (2d): a host that does not declare the reviewer as an app mints NOTHING and makes no directory", async () => {
  const directory = temporaryDirectoryForFile("reviewer-token-none-");
  const tree = join(directory, "tree");
  const stub = stubMinter(directory);
  assert.equal(await stub.ensure(tree, null), null);
  assert.deepEqual(stub.calls(), []);
  assert.equal(existsSync(tree), false);
});

test("#1348 (4): an UNREADABLE host declaration is NOT 'no app': the reviewer's app is unknown, and every mint is refused by name, with no directory made", async () => {
  const directory = temporaryDirectoryForFile("reviewer-token-unreadable-");
  const tree = join(directory, "tree");
  mkdirSync(tree);
  const app = reviewerAppOf(() => { throw new Error("the declaration cannot be read: /nowhere/host.json"); });
  assert.ok("unknown" in app, "the app is unknown, not null");
  const why = await reviewerTokenMinterAsync(app)(tree);
  assert.match(why ?? "", /cannot be read, so the reviewer's app is unknown: the declaration cannot be read/);
  assert.equal(existsSync(join(tree, "node_modules")), false, "nothing was minted into, or made in, the tree");
});

test("#1348 (4a): a host that declares the reviewer on user accounts has NO app, and mints nothing (as before)", async () => {
  const app = reviewerAppOf(() => ({}) as ReturnType<typeof homeHostConfig>);
  assert.deepEqual(app, { app: null });
  const tree = join(temporaryDirectoryForFile("reviewer-token-user-"), "tree");
  assert.equal(await reviewerTokenMinterAsync(app)(tree), null);
});
