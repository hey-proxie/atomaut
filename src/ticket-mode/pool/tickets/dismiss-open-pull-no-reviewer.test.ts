/** HEY-627: a board with no reviewer loads no gate, and still asks the code host before the MCP tool's dismissal, about its clones' repositories. A file of its own, since a gate once loaded stays for the process. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import { logged, parkedNeedsHuman, seedPullAt } from "../../pool-tracker/pool-blocker-cleared.test.support.ts";
import { poolFixture } from "../pool-fixture.ts";

test("HEY-627: a board with no reviewer gate refuses the dismissal that asks when a clone's repository cannot be told, since it could not be searched", async () => {
  const made = poolFixture({ keys: ["NBF-1"], clones: { "agent-org": temporaryDirectory("clone-") } });
  const codeHost = createFakeCodeHost();
  const pool = made.restart({ codeHost, originRun: async () => ({ status: 128, stdout: "" }) });
  parkedNeedsHuman({ ...made, codeHost } as unknown as Parameters<typeof parkedNeedsHuman>[0], { held: false, linked: false, body: "none" });
  const lines = await logged(() => assert.rejects(pool.dismiss("NBF-1", { refuseOpenPull: true }), /pull requests could not be read from the code host/));
  assert.match(lines.join(""), /the clone agent-org has no remote that names its repository/);
});

test("HEY-627: on a board that has loaded no reviewer gate, the dismissal that asks still finds the open pull request of a clone's repository", async () => {
  const made = poolFixture({ keys: ["NBF-1"], clones: { "agent-org": temporaryDirectory("clone-") } });
  const codeHost = createFakeCodeHost();
  const pool = made.restart({ codeHost, originRun: async () => ({ status: 0, stdout: "git@github.com:a11ign/agent-org.git\n" }) });
  seedPullAt(codeHost, "https://github.com/a11ign/agent-org/pull/2311", { body: "Closes NBF-1", state: "open" });
  parkedNeedsHuman({ ...made, codeHost } as unknown as Parameters<typeof parkedNeedsHuman>[0], { held: false, linked: false, body: "none" });
  await assert.rejects(pool.dismiss("NBF-1", { refuseOpenPull: true }), /has an open pull request \(a11ign\/agent-org #2311\)/);
});
