// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the minter is a stand-in script that reads no key; nothing reaches gh
/**
 * #1348: the one mint that starts a real minter, through the real default. The other cases hand `ensureReviewerToken` a spawn that answers in their own process (`app-tokens.test.ts`).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ensureReviewerToken } from "../wake/reviewer-tokens-and-checkouts.ts";
import { temporaryDirectoryForFile } from "../lib/temporary-fixture.ts";
import { APP, APP_KEY, NOW_MS } from "./app-tokens.test.support.ts";

/**
 * A minter stand-in script: records the key PATH it was handed (never a key), and writes a one-hour token into the directory it is given.
 * @param directory the directory the stand-in script and its log are written into
 */
function stubMinter(directory: string) {
  const script = join(directory, "mint.mjs");
  const log = join(directory, "minter.log");
  writeFileSync(script, `import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
appendFileSync(${JSON.stringify(log)}, process.env.A11Y_APP_KEY_PATH + "\\n");
writeFileSync(join(process.env.A11Y_APP_TOKEN_DIR, "reviewer.token"), \`\${Math.floor(${NOW_MS} / 1000) + 3600} minted-token\\n\`);
`);
  return { script, calls: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean) : []) };
}

test("#1348 (2): `ensureReviewerToken` MINTS into the tree's token directory through the minter, with the KEY PATH given to the minter alone", () => {
  const directory = temporaryDirectoryForFile("reviewer-token-mint-");
  const tree = join(directory, "tree");
  const stub = stubMinter(directory);
  assert.equal(ensureReviewerToken(tree, APP, { now: NOW_MS, script: stub.script }), null);
  assert.equal(readFileSync(join(tree, "node_modules/.cache/app-tokens/reviewer.token"), "utf8"), `${NOW_MS / 1000 + 3600} minted-token\n`);
  assert.deepEqual(stub.calls(), [APP_KEY], "the minter was handed the key's path");
  assert.deepEqual(readdirSync(join(tree, "node_modules/.cache/app-tokens")), ["reviewer.token"], "the scratch directory is gone");
});

