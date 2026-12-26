// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs `node --test` in temporary directories against a checkout made there; nothing here reaches `gh` or `herdr`
/**
 * HEY-76: the two real test files that need a named checkout run with one, and skip without it. How a run is given the checkout is `named-project-tree.e2e.test.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { PRELOAD, runNode, type ChildRun } from "../../lib/stand-ins/canary-run-fixture.ts";
import { PROJECT_TREE_ENV } from "../../test-host/test-host-project-tree.ts";
import { REPO, shellNaming, type Shell } from "./named-project-tree.test.support.ts";

test("with a checkout named, both files' meta tests and the pin run and pass", () => {
  const { status, output } = runRealFiles(shellNaming("real-named"));
  assert.equal(status, 0, output);
  for (const ran of [/✔ the script pin RAN:/, /✔ the a11ign readers RAN:/, /✔ the heading, the seven-day window/]) assert.match(output, ran);
  assert.equal(output.includes(`${PROJECT_TREE_ENV} is unset`), false, output);
});

test("with no checkout named, both files' meta tests skip and say the variable is unset", () => {
  const { status, output } = runRealFiles(shellNaming("real-unset", ""));
  assert.equal(status, 0, output);
  for (const name of ["the script pin RAN:", "the a11ign readers RAN:"]) {
    assert.match(output, new RegExp(`﹣ ${name}.*# ${PROJECT_TREE_ENV} is unset`), output);
  }
});

/** The meta tests of the two real files that need a named checkout, and the pin, as `shell` runs them. */
function runRealFiles(shell: Shell): ChildRun {
  const files = ["src/ci/ci-health-liveness.test.ts", "src/packaging/work-gate-readers/work-gate-a11ign-readers.test.ts"];
  return runNode(shell, REPO, ["--import", PRELOAD, "--test", "--test-reporter=spec", "--test-name-pattern=RAN|still the script's", ...files]);
}
