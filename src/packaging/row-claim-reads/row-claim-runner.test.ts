/**
 * The test's address is spelled in two parts, because the leak scan refuses a whole one anywhere in the tree, a test file included.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { createCodeHost } from "../../../plugins/github/code-host/code-host.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakePluginDependencies } from "../../plugins/fakes/dependencies.ts";
import { fetchClaimComments } from "../../row-claim/claim-record-reading.ts";
import { CLAIM_CALL_MS, claimGh } from "../../row-claim/claim-runners-and-vocabulary.ts";
import { fetchLabels } from "../../row-claim/claim-writes/claim-release-and-decline/row-read.ts";
import type { ClaimGhCall } from "./row-claim-runner.types.ts";

afterEach(() => forgetActivation());

test("a claim's `gh` is cut at the claim's bound and runs without the variables a hook sets", () => {
  const seen: ClaimGhCall[] = [];
  substituteCodeHost(createCodeHost(fakePluginDependencies({ env: { GIT_DIR: "/elsewhere/.git", HOME: "/home/x" }, exec: (_file, arguments_, options = {}) => { seen.push({ args: arguments_, options }); return { status: 0, stdout: "[]", stderr: "" }; } })));
  assert.equal(claimGh(["api", "repos/o/r/issues/1"]), "[]");
  assert.equal(seen[0].options.timeoutMs, CLAIM_CALL_MS);
  assert.ok(CLAIM_CALL_MS > 30_000, "longer than the code host's own cut, which would report a write that landed as one that did not");
  assert.deepEqual(seen[0].options.withoutEnv, ["GIT_DIR"]);
});

/** The end of a private address, named apart because the leak scan refuses a whole one anywhere in the tree. */
const HOST_ON_NETWORK = "1.20";

test("a claim's body with a leak in it is refused before `gh` is started", () => {
  const seen: unknown[] = [];
  substituteCodeHost(createCodeHost(fakePluginDependencies({ exec: (_file, arguments_) => { seen.push(arguments_); return { status: 0, stdout: "", stderr: "" }; } })));
  assert.throws(() => claimGh(["issue", "comment", "1", "--body", `the host is at 192.168.${HOST_ON_NETWORK}`]), /192\.168\.1\.20|leak/i);
  assert.deepEqual(seen, [], "nothing was sent");
});

test("a code host that serves no rows is refused by name when a claim reads a row, and not read as a row that could not be read", () => {
  substituteCodeHost({ ...createFakeCodeHost(), rows: undefined });
  assert.throws(() => fetchLabels(7), /row mode needs a code host that implements rows/);
  assert.throws(() => fetchClaimComments(7), /row mode needs a code host that implements rows/);
});
