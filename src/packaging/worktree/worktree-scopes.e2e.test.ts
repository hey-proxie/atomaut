// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- an empty directory; nothing reaches the network
/** `worktree-owner.ts` starts as a program; what it says of a tree is `worktree-scopes.test.ts`'s. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

test("run as a program, it says who owns the tree it is given", () => {
  const tree = temporaryDirectory("whose-program-");
  const ran = spawnSync(process.execPath, [fileURLToPath(new URL("../../worktree/worktree-owner.ts", import.meta.url)), tree], { encoding: "utf8" });
  assert.equal(ran.status, 0, ran.stderr);
  assert.ok(ran.stdout.startsWith(`${tree}: UNSTAMPED`), ran.stdout);
});
