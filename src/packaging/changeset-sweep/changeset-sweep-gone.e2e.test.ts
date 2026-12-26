// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- no --file; nothing reaches the network
/** `changeset-sweep-gone.ts` starts as a program; what it judges is `changeset-sweep-gone.test.ts`'s. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

test("run as a program, it ends with exit 1 without a --file", () => {
  const ran = spawnSync(process.execPath, [fileURLToPath(new URL("../../../scripts/changeset-sweep-gone.ts", import.meta.url))], { encoding: "utf8" });
  assert.equal(ran.status, 1, ran.stdout);
});
