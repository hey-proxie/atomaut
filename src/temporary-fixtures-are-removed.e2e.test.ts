// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs test files under `node --test` against a temp directory of its own; nothing here reaches `gh`, `herdr` or `git`
/** The live half of `temporary-fixtures-are-removed.test.ts`: the files that row fixed, run for real. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { compareCodeUnits } from "./lib/code-unit-order.ts";
import type { FixtureRun } from "./temporary-fixtures-are-removed.types.ts";

const SRC = dirname(fileURLToPath(import.meta.url));
const TOOL_ROOT = dirname(SRC);

/** tsx's own transform cache (`--import tsx` makes `tsx-<uid>` under `TMPDIR`): one directory per user, reused by every run, and not a test's. */
const TSX_CACHE = /^tsx-\d+$/;

/**
 * What a run left in `dir`: the names, sorted, so a failure says which prefix leaked.
 * @param directory the directory the run was given
 */
const leftIn = (directory: string) => readdirSync(directory).filter((name) => !TSX_CACHE.test(name)).toSorted(compareCodeUnits);

/**
 * Runs node with the given arguments under a temporary directory of its own, and reports what the run left in it.
 * A directory of its own gives the same reading as listing /tmp before and after, without another session's suite writing into the count.
 * @param arguments_ the node arguments
 * @returns what was left, the exit status and the output
 */
function runUnderOwnTemporary(arguments_: string[]): FixtureRun {
  const own = mkdtempSync(join(tmpdir(), "tmp-fixtures-live-"));
  const scratch = mkdtempSync(join(tmpdir(), "tmp-fixtures-host-"));
  try {
    const run = spawnSync(process.execPath, arguments_, { cwd: TOOL_ROOT, env: environmentWithHost(scratch, own), encoding: "utf8" });
    return { left: leftIn(own), status: run.status, output: `${run.stdout}${run.stderr}` };
  } finally {
    rmSync(own, { recursive: true, force: true });
    rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * The environment the fixed files run in. They refuse at import when ATOMAUT_HOST names no project, so a checkout that exports none would fail the live reading without a leak.
 * @param scratch the directory a fixture project may be written into
 * @param own the directory that TMPDIR is pointed at
 */
function environmentWithHost(scratch: string, own: string): NodeJS.ProcessEnv {
  const environment = { ...process.env, TMPDIR: own };
  if (process.env.ATOMAUT_HOST) return environment;
  const project = join(scratch, "project");
  cpSync(join(SRC, "packaging/fixtures/org-health/project"), project, { recursive: true });
  const hostFile = join(scratch, "host.json");
  writeFileSync(hostFile, JSON.stringify({ schema: 1, home: scratch, binDir: join(scratch, "bin"), primary: "fixture", projects: [{ id: "fixture", checkout: project }],
    gh: { workers: join(scratch, "workers"), leads: join(scratch, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
  return { ...environment, ATOMAUT_HOST: hostFile };
}

/** The files this row fixed. Each is run for real, so a regression to a bare `mkdtempSync` shows as a name. */
const FIXED_FILES = [
  "src/packaging/pr-open/pr-open-requires-verify-stamp.test.ts",
  "src/packaging/closes-declaration/closes-mismatch-check.test.ts",
  "src/packaging/review-verdict/review-attribution.e2e.test.ts",
  "src/packaging/trace/trace-weekly-post.e2e.test.ts",
  "src/trace/ingest/ingest-state.test.ts",
  "src/packaging/prune-temporary/prune-temporary.test.ts",
  "src/packaging/host-units.test.ts",
];

test("LIVE POSITIVE CONTROL: a script that makes a directory and never removes it leaves one, and the reading says so", () => {
  const { left } = runUnderOwnTemporary(["-e", 'require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "leaky-"))']);
  assert.equal(left.length, 1);
  assert.match(left[0], /^leaky-/);
});

test("LIVE: running the files this row fixed leaves no entry in the temp directory they were given", { timeout: 600_000 }, () => {
  for (const file of FIXED_FILES) assert.ok(relative(TOOL_ROOT, join(TOOL_ROOT, file)) === file, file);
  const { left, status, output } = runUnderOwnTemporary(["--test", ...FIXED_FILES]);
  assert.equal(status, 0, `the fixed files did not pass under node --test, so what they left is not a reading:\n${output.slice(-2000)}`);
  assert.deepEqual(left, []);
});
