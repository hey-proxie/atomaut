/** module: the head a stacked blocker's branch keeps when the remote cannot say where it is (A11-116). The git is the stand-in, so no program is started. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { programStandIns } from "../pool/fixtures/program-stand-ins.test.support.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { readHeads } from "./blocker-and-plan-reads.ts";

const HEAD = "a".repeat(40);
const BLOCKER = { key: "NBF-0", state: "started", status: "In Progress", branch: "nbf-0-fit", pulls: {}, head: HEAD };

test("A11-116: a remote that cannot say where a blocker's branch is leaves the head the blocker last had", async () => {
  const fixture = poolFixture({ clones: { "nbl-ui-netbox": temporaryDirectory("blocker-heads-") } });
  fixture.store.set({ ...fixture.store.get(), entries: fixture.store.get().entries.map((entry) => ({ ...entry, plannedRepo: "nbl-ui-netbox", blockers: [BLOCKER] })) });
  const context = newPoolContext(fixture.store, fixture.deps({ ...programStandIns() }));
  await readHeads(context, ["NBF-1"]);
  assert.deepEqual(fixture.entry("NBF-1").blockers?.map(({ head }) => head), [HEAD]);
});
