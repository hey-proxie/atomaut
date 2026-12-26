// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs rstest in temporary directories against a checkout made there; nothing here reaches `gh` or `herdr`
/**
 * HEY-76: A TEST RUN READS A CHECKOUT NAMED ON PURPOSE, AND CANNOT WRITE IT. `ATOMAUT_TEST_PROJECT_TREE` names one, and the run is given a clone
 * of it (`src/test-host/test-host-project-tree.ts`). Each case here names a checkout made for it, runs a canary test under the real config's `globalSetup` and
 * `setupFiles`, and reads what the canary saw and what the run said of the checkout. The writer that goes round the
 * clone is the control: a sentinel that never fires would pass every other case. The same over `node --test` with the preload is
 * `named-project-tree-preload.e2e.test.ts`, and the two real test files that need such a checkout are `named-project-tree-real-files.e2e.test.ts`.
 *
 * ITS SUBJECT IS A RUNNING PROGRAM (the test runners and what they do to a checkout), so it stays one that starts them.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { canaryUnderRootRunner, NO_ROOT_CONFIG } from "../../lib/stand-ins/canary-run-fixture.ts";
import { assertCaught, assertRefused, assertServedAClone, isUnder, LEAK, READER, seenBy, shellNaming, WRITER } from "./named-project-tree.test.support.ts";
import type { DeclaredCheckout, PassingRunCache, PassingRun } from "./named-project-tree.types.ts";

/** One run for the two cases that pass: its canary reads what it is served, and then writes the declaration of it, saying where to `HEY76_OUT` with `.writer` after it. */
const READS_THEN_WRITES = `{ ${READER} } { process.env.HEY76_OUT += ".writer"; ${WRITER} }`;

const passed: PassingRunCache = {};

/** The run of `READS_THEN_WRITES`, made by the first case that asks. */
function passingRun(): PassingRun {
  passed.run ??= makePassingRun();
  return passed.run;
}

function makePassingRun(): PassingRun {
  const shell = shellNaming("rstest-reads-writes");
  return { shell, result: canaryUnderRootRunner(shell, READS_THEN_WRITES) };
}

test("under rstest, a named checkout is served as a clone of its committed tree", { skip: NO_ROOT_CONFIG }, () => {
  const { shell, result } = passingRun();
  assertServedAClone(shell, result);
});

test("under rstest, a test that writes the project it is served leaves the named checkout as it was", { skip: NO_ROOT_CONFIG }, () => {
  const { shell, result } = passingRun();
  const { declaration } = seenBy<DeclaredCheckout>({ ...shell, out: `${shell.out}.writer` }, result);
  assert.ok(isUnder(shell.temp, declaration), declaration);
});

test("under rstest, a run that changes the named checkout's declaration fails and names it", { skip: NO_ROOT_CONFIG }, () => {
  const shell = shellNaming("rstest-leaks");
  assertCaught(shell, canaryUnderRootRunner(shell, LEAK));
});

test("under rstest, a name that is no checkout fails the run before any test", { skip: NO_ROOT_CONFIG }, () => {
  assertRefused("rstest-refused", canaryUnderRootRunner);
});
