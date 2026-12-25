// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every gh here is a stub or the run's own shim; nothing reaches the network
/**
 * HEY-178: the test run's `gh` guard (`test-run-gh.ts`). A `gh` call the shim does not pass on is refused and recorded; four local calls reach the NEXT `gh` on `PATH`
 * with an empty `GH_CONFIG_DIR`; a test's own stub still comes first; no token reaches a child; the teardown names each test file that called `gh`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { temporaryDirectory } from "../lib/tmp-fixture.ts";
import { GH_CREDENTIAL_ENV, hasRunGh, layRunGh, preloadRunGh, readLedger, summaryLines, summaryOf, TEST_GH_GUARD_ENV } from "./test-run-gh.ts";
import type { GuardBody, RecordingGh } from "./test-run-gh.types.ts";

const SYSTEM_PATH = "/usr/bin:/bin";

/** A directory holding a `gh` that appends `<GH_CONFIG_DIR>|<GH_TOKEN or none>|<args>` to `calls` and exits 0: the "next `gh`" the shim passes on to. */
function recordingGh(): RecordingGh {
  const directory = temporaryDirectory("test-run-gh-next-");
  const log = join(directory, "calls");
  writeFileSync(join(directory, "gh"), `#!/bin/sh\necho "$GH_CONFIG_DIR|\${GH_TOKEN:-none}|$*" >> '${log}'\n`);
  chmodSync(join(directory, "gh"), 0o755);
  return { directory, calls: () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []) };
}

/** Run `body` with the guard laid over a `PATH` whose next `gh` is in `next`, and `extra` in the environment; the guard is removed after it. */
function withGuard(next: string, extra: NodeJS.ProcessEnv, body: GuardBody): void {
  const environment: NodeJS.ProcessEnv = { PATH: `${next}${delimiter}${SYSTEM_PATH}`, TMPDIR: temporaryDirectory("test-run-gh-tmp-"), ...extra };
  const guard = layRunGh(environment);
  try {
    body(environment, guard);
  } finally {
    guard.remove();
  }
}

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
    for (const commandLine of ["pr create --title x", "extension install owner/gh-x", "extension", "version --json", "--version --help", "auth status", "", "issue comment 1 --body hi"]) {
      assert.equal(sh(`gh ${commandLine}`, environment).status, 1, `gh ${commandLine}`);
    }
    assert.deepEqual(next.calls(), []);
  });
});

test("`--version`, `version`, `help` and `extension list` reach the next gh, whose GH_CONFIG_DIR is the run's empty directory", () => {
  const next = recordingGh();
  withGuard(next.directory, { GH_CONFIG_DIR: "/the/callers/own" }, (environment, guard) => {
    const allowed = ["--version", "version", "help", "help api", "extension list"];
    for (const commandLine of allowed) assert.equal(sh(`gh ${commandLine}`, environment).status, 0, `gh ${commandLine}`);
    const config = join(guard.directory, "config");
    assert.deepEqual(next.calls(), allowed.map((commandLine) => `${config}|none|${commandLine}`));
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
