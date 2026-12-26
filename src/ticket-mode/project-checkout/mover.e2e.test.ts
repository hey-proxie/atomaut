// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the pass over real temporary git repositories and a stand-in command; no network and no `gh`
/** The pass over a real checkout with real git: it fetches, sees the checkout behind, runs the command, and records it. `mover.test.ts` holds every case. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { checkoutFixture, git, headOf, refOf } from "./checkout-fixture.ts";
import { projectCheckoutPass } from "./mover.ts";
import type { MoverDependencies } from "./mover.types.ts";
import { readRecord } from "./record.ts";

test("real git: a checkout behind for 10 minutes has its command run, and ends at origin's main", async () => {
  const { checkout, pushCommit } = checkoutFixture();
  const at = pushCommit("second");
  const dependencies: MoverDependencies = {
    git, say: () => {}, toolRoot: "/tool", nodePath: "/node", now: () => at + 600_000,
    projects: () => [{ id: "a11ign", checkout, beforeTick: "agent-org primary:update" }],
    run: async (cwd) => (fixtureGit(cwd, "checkout", "--quiet", "--detach", "origin/main"), { status: 0, output: "" }),
  };
  await projectCheckoutPass(dependencies)();
  assert.equal(headOf(checkout), refOf(checkout, "origin/main"));
  const record = await readRecord(checkout);
  assert.deepEqual([record.ref, record.run?.ok], ["origin/main", true]);
});
