// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every gh here is a stub or the run's own shim; nothing reaches the network
/**
 * HEY-178: the test run's `gh` guard (`test-run-gh.ts`). A `gh` call the shim does not pass on is refused and recorded; four local calls reach the NEXT `gh` on `PATH`
 * with an empty `GH_CONFIG_DIR`; a test's own stub still comes first; no token reaches a child; the teardown names each test file that called `gh`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";
import { GH_CREDENTIAL_ENV, hasRunGh, preloadRunGh, readLedger, summaryLines, TEST_GH_GUARD_ENV } from "./test-run-gh.ts";
import { withGuard, recordingGh, SYSTEM_PATH } from "./test-run-gh.test.support.ts";

test("the four token variables are absent from an environment that had them, and the guard names its directory", () => {
  const tokens = Object.fromEntries(GH_CREDENTIAL_ENV.map((name) => [name, "secret"]));
  withGuard(recordingGh().directory, tokens, (environment, guard) => {
    for (const name of GH_CREDENTIAL_ENV) assert.equal(environment[name], undefined, name);
    assert.equal(environment[TEST_GH_GUARD_ENV], guard.directory);
    assert.equal(environment.GH_CONFIG_DIR, undefined);
    assert.equal(environment.PATH?.split(delimiter)[0], guard.directory);
  });
});

test("laying twice, the globalSetup and then the setup file in the same environment, leaves one shim directory on PATH", () => {
  withGuard(recordingGh().directory, {}, (environment, guard) => {
    const again: NodeJS.ProcessEnv = { ...environment, GH_TOKEN: "secret" };
    assert.equal(hasRunGh(again), true);
    preloadRunGh(again);
    assert.equal(again.PATH, environment.PATH);
    assert.equal(again[TEST_GH_GUARD_ENV], guard.directory);
    assert.equal(again.GH_TOKEN, undefined);
    assert.equal(again.PATH?.split(delimiter).filter((entry) => existsSync(join(entry, "ledger"))).length, 1);
  });
});

test("an environment whose guard is not first on PATH is not guarded", () => {
  withGuard(recordingGh().directory, {}, (environment, guard) => {
    assert.equal(hasRunGh({ ...environment, PATH: `${SYSTEM_PATH}${delimiter}${guard.directory}` }), false);
    assert.equal(hasRunGh({ PATH: environment.PATH }), false);
  });
});

test("an environment whose guard is gone is not guarded", () => {
  const stale: NodeJS.ProcessEnv = {};
  withGuard(recordingGh().directory, {}, (environment) => Object.assign(stale, environment));
  assert.equal(hasRunGh(stale), false);
});

test("the ledger names each test file by its TMPDIR, and the summary counts its refused and passed calls", () => {
  const runRoot = "/run/tmp/run-1";
  const ledger = [
    `refused\t${runRoot}/src@-a.test.ts\tapi repos/o/r/pulls/1`,
    `refused\t${runRoot}/src@-a.test.ts\tapi repos/o/r/pulls/2`,
    `passed\t${runRoot}/src@-a.test.ts\textension list`,
    `refused\t${runRoot}/src@-@@b.test.ts\textension install x/y`,
    `passed\t/elsewhere\t--version`,
    "",
  ].join("\n");
  const calls = readLedger(ledger, runRoot);
  assert.deepEqual(calls, [
    { file: "/elsewhere", refused: 0, passed: 1, shapes: ["--version"] },
    { file: "src/@b.test.ts", refused: 1, passed: 0, shapes: ["extension install"] },
    { file: "src/a.test.ts", refused: 2, passed: 1, shapes: ["api", "extension list"] },
  ]);
  assert.deepEqual(summaryLines(calls), [
    "test run gh guard (HEY-178): 3 test files called gh: 3 calls refused, 2 passed to the next gh",
    "  /elsewhere: refused 0, passed 1 (--version)",
    "  src/@b.test.ts: refused 1, passed 0 (extension install)",
    "  src/a.test.ts: refused 2, passed 1 (api; extension list)",
  ]);
  assert.deepEqual(summaryLines([]), []);
});
