// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every gh here is a stub or the run's own shim; nothing reaches the network
/**
 * HEY-178: the test run's `gh` guard (`test-run-gh.ts`). A `gh` call the shim does not pass on is refused and recorded; four local calls reach the NEXT `gh` on `PATH`
 * with an empty `GH_CONFIG_DIR`; a test's own stub still comes first; no token reaches a child; the teardown names each test file that called `gh`.
 * One call for each arm of the shim that refuses: no arm at all, `extension` without `list`, and `version` with a second word.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, symlinkSync } from "node:fs";
import { delimiter, join } from "node:path";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { summaryOf } from "./test-run-gh.ts";
import { withGuard, recordingGh } from "./test-run-gh.test.support.ts";

function sh(command: string, environment: NodeJS.ProcessEnv) {
  return spawnSync("/bin/sh", ["-c", command], { env: environment, encoding: "utf8" });
}

test("a `gh api` call that inherits the run's environment is refused: exit 1, one line, and the next gh never starts", () => {
  const next = recordingGh();
  withGuard(next.directory, {}, (environment) => {
    const result = sh("gh api repos/o/r/pulls/1", environment);
    assert.equal(result.status, 1);
    assert.equal(result.stderr, "gh: refused by the test run (HEY-178): api repos/o/r/pulls/1. A test gives gh a stub of its own, first on PATH.\n");
    assert.deepEqual(next.calls(), []);
  });
});

test("every other subcommand is refused too, and a call that only starts like an allowed one is not allowed", () => {
  const next = recordingGh();
  withGuard(next.directory, {}, (environment) => {
    for (const arguments_ of ["pr create --title x", "extension install owner/gh-x", "version --json"]) {
      const refused = sh(`gh ${arguments_}`, environment);
      assert.deepEqual([refused.status, refused.stderr.split(". A test", 1)[0]], [1, `gh: refused by the test run (HEY-178): ${arguments_}`], `gh ${arguments_}`);
    }
    assert.deepEqual(next.calls(), []);
  });
});

test("`--version`, `version`, `help` and `extension list` reach the next gh, whose GH_CONFIG_DIR is the run's empty directory", () => {
  const next = recordingGh();
  withGuard(next.directory, { GH_CONFIG_DIR: "/the/callers/own" }, (environment, guard) => {
    const allowed = ["--version", "version", "help", "help api", "extension list"];
    for (const arguments_ of allowed) assert.equal(sh(`gh ${arguments_}`, environment).status, 0, `gh ${arguments_}`);
    const config = join(guard.directory, "config");
    assert.deepEqual(next.calls(), allowed.map((arguments_) => `${config}|none|${arguments_}`));
    assert.deepEqual(readdirSync(config), []);
  });
});

test("a call that is passed on says so when no gh follows the shim", () => {
  const onlyTr = temporaryDirectory("test-run-gh-tools-");
  symlinkSync("/usr/bin/tr", join(onlyTr, "tr"));
  withGuard(temporaryDirectory("test-run-gh-empty-"), {}, (environment, guard) => {
    const result = sh("gh --version", { ...environment, PATH: `${guard.directory}${delimiter}${onlyTr}` });
    assert.equal(result.status, 127);
    assert.match(result.stderr, /no gh after the test run's shim/);
  });
});

test("a stub a test prepends to the inherited PATH is reached instead of the shim", () => {
  const own = recordingGh();
  withGuard(recordingGh().directory, {}, (environment, guard) => {
    assert.equal(sh("gh api repos/o/r/pulls/1", { ...environment, PATH: `${own.directory}${delimiter}${environment.PATH}` }).status, 0);
    assert.equal(own.calls().length, 1);
    assert.equal(readFileSync(join(guard.directory, "ledger"), "utf8"), "");
  });
});

test("the summary of a laid guard reads what the shim recorded, from the run's private TMPDIR", () => {
  const runRoot = temporaryDirectory("test-run-gh-run-");
  const fileDirectory = join(runRoot, "src@-x.test.ts");
  mkdirSync(fileDirectory);
  withGuard(recordingGh().directory, { TMPDIR: fileDirectory, A11Y_PRIVATE_TMP_RUN: runRoot }, (environment, guard) => {
    sh("gh pr comment 1; gh extension list", environment);
    assert.deepEqual(summaryOf(guard.directory, environment), [
      "test run gh guard (HEY-178): 1 test files called gh: 1 calls refused, 1 passed to the next gh",
      "  src/x.test.ts: refused 1, passed 1 (pr comment; extension list)",
    ]);
  });
});
