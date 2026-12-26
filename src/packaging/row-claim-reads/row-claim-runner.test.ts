// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `exec` is a recorder: no GitHub CLI runs
/**
 * The test's address is spelled in two parts, because the leak scan refuses a whole one anywhere in the tree, a test file included.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { CLAIM_CALL_MS, claimGh, fetchClaimComments, fetchLabels } from "../../row-claim-program.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { fakePluginDependencies } from "../../plugins/fakes/dependencies.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createCodeHost } from "../../../plugins/github/code-host/code-host.ts";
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

test("a claim's body with a leak in it is refused before `gh` is started", () => {
  const seen: unknown[] = [];
  substituteCodeHost(createCodeHost(fakePluginDependencies({ exec: (_file, arguments_) => { seen.push(arguments_); return { status: 0, stdout: "", stderr: "" }; } })));
  // eslint-disable-next-line unicorn/no-useless-concat -- the leak scan refuses a whole address anywhere in the tree, so the address is spelled in two parts
  assert.throws(() => claimGh(["issue", "comment", "1", "--body", "the host is at 192.168." + "1.20"]), /192\.168\.1\.20|leak/i);
  assert.deepEqual(seen, [], "nothing was sent");
});

test("a code host that serves no rows is refused by name when a claim reads a row, and not read as a row that could not be read", () => {
  substituteCodeHost({ ...createFakeCodeHost(), rows: undefined });
  assert.throws(() => fetchLabels(7), /row mode needs a code host that implements rows/);
  assert.throws(() => fetchClaimComments(7), /row mode needs a code host that implements rows/);
});
