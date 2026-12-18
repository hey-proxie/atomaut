// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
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
import { tmpDir } from "./lib/tmp-fixture.ts";
import { GH_CREDENTIAL_ENV, hasRunGh, layRunGh, type LaidGuard, preloadRunGh, readLedger, summaryLines, summaryOf, TEST_GH_GUARD_ENV } from "./test-run-gh.ts";

const SYSTEM_PATH = "/usr/bin:/bin";

/** A directory holding a `gh` that appends `<GH_CONFIG_DIR>|<GH_TOKEN or none>|<args>` to `calls` and exits 0: the "next `gh`" the shim passes on to. */
function recordingGh(): { dir: string; calls: () => string[] } {
  const dir = tmpDir("test-run-gh-next-");
  const log = join(dir, "calls");
  writeFileSync(join(dir, "gh"), `#!/bin/sh\necho "$GH_CONFIG_DIR|\${GH_TOKEN:-none}|$*" >> '${log}'\n`);
  chmodSync(join(dir, "gh"), 0o755);
  return { dir, calls: () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []) };
}

/** Run `body` with the guard laid over a `PATH` whose next `gh` is in `next`, and `extra` in the environment; the guard is removed after it. */
function withGuard(next: string, extra: NodeJS.ProcessEnv, body: (env: NodeJS.ProcessEnv, guard: LaidGuard) => void): void {
  const env: NodeJS.ProcessEnv = { PATH: `${next}${delimiter}${SYSTEM_PATH}`, TMPDIR: tmpDir("test-run-gh-tmp-"), ...extra };
  const guard = layRunGh(env);
  try {
    body(env, guard);
  } finally {
    guard.remove();
  }
}

function sh(command: string, env: NodeJS.ProcessEnv) {
  return spawnSync("/bin/sh", ["-c", command], { env, encoding: "utf8" });
}

test("a `gh api` call that inherits the run's environment is refused: exit 1, one line, and the next gh never starts", () => {
  const next = recordingGh();
  withGuard(next.dir, {}, (env) => {
    const result = sh("gh api repos/o/r/pulls/1", env);
    assert.equal(result.status, 1);
    assert.equal(result.stderr, "gh: refused by the test run (HEY-178): api repos/o/r/pulls/1. A test gives gh a stub of its own, first on PATH.\n");
    assert.deepEqual(next.calls(), []);
  });
});

test("every other subcommand is refused too, and a call that only starts like an allowed one is not allowed", () => {
  const next = recordingGh();
  withGuard(next.dir, {}, (env) => {
    for (const args of ["pr create --title x", "extension install owner/gh-x", "extension", "version --json", "--version --help", "auth status", "", "issue comment 1 --body hi"]) {
      assert.equal(sh(`gh ${args}`, env).status, 1, `gh ${args}`);
    }
    assert.deepEqual(next.calls(), []);
  });
});

test("`--version`, `version`, `help` and `extension list` reach the next gh, whose GH_CONFIG_DIR is the run's empty directory", () => {
  const next = recordingGh();
  withGuard(next.dir, { GH_CONFIG_DIR: "/the/callers/own" }, (env, guard) => {
    const allowed = ["--version", "version", "help", "help api", "extension list"];
    for (const args of allowed) assert.equal(sh(`gh ${args}`, env).status, 0, `gh ${args}`);
    const config = join(guard.dir, "config");
    assert.deepEqual(next.calls(), allowed.map((args) => `${config}|none|${args}`));
    assert.deepEqual(readdirSync(config), []);
  });
});

test("a call that is passed on says so when no gh follows the shim", () => {
  const onlyTr = tmpDir("test-run-gh-tools-");
  symlinkSync("/usr/bin/tr", join(onlyTr, "tr"));
  withGuard(tmpDir("test-run-gh-empty-"), {}, (env, guard) => {
    const result = sh("gh --version", { ...env, PATH: `${guard.dir}${delimiter}${onlyTr}` });
    assert.equal(result.status, 127);
    assert.match(result.stderr, /no gh after the test run's shim/);
  });
});

test("a stub a test prepends to the inherited PATH is reached instead of the shim", () => {
  const own = recordingGh();
  withGuard(recordingGh().dir, {}, (env, guard) => {
    assert.equal(sh("gh api repos/o/r/pulls/1", { ...env, PATH: `${own.dir}${delimiter}${env.PATH}` }).status, 0);
    assert.equal(own.calls().length, 1);
    assert.equal(readFileSync(join(guard.dir, "ledger"), "utf8"), "");
  });
});

test("the four token variables are absent from an environment that had them, and the guard names its directory", () => {
  const tokens = Object.fromEntries(GH_CREDENTIAL_ENV.map((name) => [name, "secret"]));
  withGuard(recordingGh().dir, tokens, (env, guard) => {
    for (const name of GH_CREDENTIAL_ENV) assert.equal(env[name], undefined, name);
    assert.equal(env[TEST_GH_GUARD_ENV], guard.dir);
    assert.equal(env.GH_CONFIG_DIR, undefined);
    assert.equal(env.PATH?.split(delimiter)[0], guard.dir);
  });
});

test("laying twice, the globalSetup and then the setup file in the same environment, leaves one shim directory on PATH", () => {
  withGuard(recordingGh().dir, {}, (env, guard) => {
    const again: NodeJS.ProcessEnv = { ...env, GH_TOKEN: "secret" };
    assert.equal(hasRunGh(again), true);
    preloadRunGh(again);
    assert.equal(again.PATH, env.PATH);
    assert.equal(again[TEST_GH_GUARD_ENV], guard.dir);
    assert.equal(again.GH_TOKEN, undefined);
    assert.equal(again.PATH?.split(delimiter).filter((entry) => existsSync(join(entry, "ledger"))).length, 1);
  });
});

test("an environment whose guard is not first on PATH is not guarded", () => {
  withGuard(recordingGh().dir, {}, (env, guard) => {
    assert.equal(hasRunGh({ ...env, PATH: `${SYSTEM_PATH}${delimiter}${guard.dir}` }), false);
    assert.equal(hasRunGh({ PATH: env.PATH }), false);
  });
});

test("an environment whose guard is gone is not guarded", () => {
  const stale: NodeJS.ProcessEnv = {};
  withGuard(recordingGh().dir, {}, (env) => Object.assign(stale, env));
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
  const runRoot = tmpDir("test-run-gh-run-");
  const fileDir = join(runRoot, "src@-x.test.ts");
  mkdirSync(fileDir);
  withGuard(recordingGh().dir, { TMPDIR: fileDir, A11Y_PRIVATE_TMP_RUN: runRoot }, (env, guard) => {
    sh("gh pr comment 1; gh extension list", env);
    assert.deepEqual(summaryOf(guard.dir, env), [
      "test run gh guard (HEY-178): 1 test files called gh: 1 calls refused, 1 passed to the next gh",
      "  src/x.test.ts: refused 1, passed 1 (pr comment; extension list)",
    ]);
  });
});
