/**
 * The project this file runs against is a recorded one, so the host file is set before the module is imported: its imports read the project's declaration when they are imported.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { HOST_FILE } from "../agents/worker-stop-hook.test.support.ts";

process.env.ATOMAUT_HOST = HOST_FILE;

const { pullsOfRepository } = await import("./live-seams.ts");
const { forgetActivation, substituteCodeHost } = await import("../plugins/active.ts");
const { createFakeCodeHost } = await import("../plugins/fakes/code-host.ts");
const { fakePull } = await import("../plugins/fakes/pulls/code-host-pulls.ts");

afterEach(() => forgetActivation());

const SESSION = "worker-agent-org-853";
const REPO = "a11ign/agent-org";

test("the pull requests of a repository are listed in any state, each stamped with the repository it was listed from", () => {
  const host = createFakeCodeHost();
  host.rowsWorld.repo = REPO;
  fakePull(host.rowsWorld, 901, { headRefName: "agent/a-stop-hook-in-agent-org-853", title: "A Stop hook", labels: [`session:${SESSION}`], body: "Closes #853" });
  fakePull(host.rowsWorld, 902, { headRefName: "agent/merged", merged: true, mergedAt: "2026-10-11T08:00:00Z" });
  substituteCodeHost(host);
  const listed = pullsOfRepository(REPO, () => { throw new Error("the listing runs on the code host's rows, not on the hook's program"); });
  assert.deepEqual(listed.map((pr) => [pr.number, pr.state, pr.repo]), [[901, "OPEN", REPO], [902, "MERGED", REPO]]);
  assert.deepEqual(listed[0].labels, [{ name: `session:${SESSION}` }]);
  assert.equal(listed[0].body, "Closes #853");
});
