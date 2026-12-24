// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the tracker here is the fake code host, and the only `gh` is a stub on PATH for the process cases (the first-wave read, the CLI); nothing imported reaches the real one
/**
 * The claim of a row by a drained role, through `claimRow` and the `row-claim` CLI, and the teardown of the fixture repository the CLI runs in.
 */
import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, existsSync, writeFileSync, chmodSync, readdirSync } from "node:fs";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { sandboxGitEnv } from "../../lib/git-env.ts";
import { FIXTURE_DIR, copyToolAndProject, importClosure, toolFile, drainedRoles, sparePathsFrom, claimRow, REPO, createFakeCodeHost, fakeRow, substituteCodeHost, forgetActivation, STANDING, SESSIONS_JSON, DRAINED_SESSIONS, DRAINED_SESSIONS_TEXT } from "./drain-fixture.ts";

after(() => rmSync(FIXTURE_DIR, { recursive: true, force: true }));
afterEach(() => forgetActivation());

/**
 * A claim has no `run` for GitHub: the code host is the fake's, holding one `ready` row (and, when it is already the session's, its labels).
 * @param cmd the command the claim tried to run
 */
const noGh = (cmd: string): string => {
  throw new Error(`a claim reached \`${cmd}\` through its run: GitHub is the code host's`);
};

/** A row that satisfies the issue template and names no file, so the claim's other checks have nothing to refuse and the drain is the one under test. */
const ROW_BODY = "## Region\n\nNo file declared here.\n\n## Acceptance\n\n```bash\ntrue\n```\n\n## Open-check\n\nTRUE ALREADY\n";

const claimAs = (session: string, drained: string[], { alreadyMine = false }: { alreadyMine?: boolean } = {}) => {
  readyRow(session, { alreadyMine });
  return claimRow(2324, session, { run: noGh as never, moveStatus: () => ({ moved: true }), drained });
};
function readyRow(session: string, { alreadyMine }: { alreadyMine: boolean }) {
  const host = createFakeCodeHost();
  host.rowsWorld.repo = REPO;
  const row = fakeRow(host.rowsWorld, 2324, { title: "A row", body: ROW_BODY, labels: ["ready", ...(alreadyMine ? [`session:${session}`, "in-progress"] : [])], onBoard: true });
  host.rowsWorld.rows.set(2324, row);
  substituteCodeHost(host);
  return row;
}

test("#2324 (3) ACCEPTANCE: `claimRow` by a drained role is refused, naming the drain, and NOTHING is written", () => {
  const row = readyRow("worker-judge", { alreadyMine: false });
  const got = claimRow(2324, "worker-judge", { run: noGh as never, moveStatus: () => ({ moved: true }), drained: STANDING });
  assert.equal(got.claimed, false);
  assert.match((got as { reason: string }).reason, /worker-judge is DRAINED/);
  assert.deepEqual([row.labels, row.comments], [["ready"], []], "a refused claim leaves the row exactly as it found it");
});

test("#2324 (3) POSITIVE CONTROLS through `claimRow`: a spare claims, an empty drain claims, and a drained role RESUMING its own row claims", () => {
  assert.equal(claimAs("worker-4", STANDING).claimed, true, "a spare is not drained");
  assert.equal(claimAs("worker-judge", []).claimed, true, "the same drained role once the drain lifted");
  assert.equal(claimAs("worker-judge", STANDING, { alreadyMine: true }).claimed, true,
    "a row the role already holds is not a NEW row: resuming dispatched -> started must keep working");
});

const ROW_CLAIM_ENTRY = fileURLToPath(new URL("../../row-claim.ts", import.meta.url));
const GH_READY_ROW = `#!/bin/sh
case "$*" in
  *"api repos/"*"/issues/"*"/"*) exit 1 ;;
  *"api repos/"*"/issues/"*) printf '%s' '{"number":2324,"title":"A row","state":"open","labels":[{"name":"ready"}]}' ;;
  *) exit 1 ;;
esac
`;

const TEARDOWN_ATTEMPTS = 20;
const TEARDOWN_PAUSE_MS = 100;

/**
 * Drives `row-claim.ts claim` itself, since an injected seam is what a deleted call goes around; with no ledger the drain stays in force.
 * CI's clone is refused by the launch gate, so the launch reason is set.
 * @param session the session that claims the row
 * @param ledger the cycle ledger's text, or `null` to write none
 */
function claimProcess(session: string, ledger: string | null) {
  const dir = mkdtempSync(join(tmpdir(), "row-claim-drain-"));
  try {
    return runClaimCli(dir, session, ledger);
  } finally {
    removeFixture(dir);
  }
}

function runClaimCli(dir: string, session: string, ledger: string | null) {
  writeFileSync(join(dir, "gh"), GH_READY_ROW);
  chmodSync(join(dir, "gh"), 0o755);
  if (ledger !== null) writeCycleLedger(dir, ledger);
  const { entry, env } = copyClosureAsRepo(join(dir, "checkout"));
  return spawnSync(process.execPath, [entry, "claim", "2324", `--session=${session}`], {
    encoding: "utf8",
    env: { ...sandboxGitEnv(), ...env, HOME: dir, PATH: `${dir}:${process.env.PATH ?? ""}`, A11Y_POLICY_LAUNCH_REASON: "#2324 drives the CLI" },
  });
}

function writeCycleLedger(dir: string, ledger: string): void {
  const path = sparePathsFrom(join(dir, ".cache/atomaut/wake-ledger")).cycles;
  mkdirSync(join(dir, ".cache/atomaut"), { recursive: true });
  writeFileSync(path, ledger);
}

/**
 * Copies the entry's import closure, the rule directory and `sessions.json` into `copyRoot`, as an up-to-date repo.
 * The copy is of the working tree, so a mutation made there is the one under test, and it is a one-commit repo whose `origin/main` is that commit, since CI's clone has none and the CLI refuses when it cannot tell whether its rule is current.
 * The rule directory is reached by a string `localImports` cannot read.
 * `git commit` forks a detached maintenance child once a repo holds 100 loose objects, so the copy's repo never auto-maintains.
 * @param copyRoot the directory to copy into
 */
function copyClosureAsRepo(copyRoot: string): { entry: string; env: Record<string, string> } {
  const rules = readdirSync(toolFile("src/row-claim")).map((name) => toolFile(`src/row-claim/${name}`));
  const copy = copyToolAndProject(ROW_CLAIM_ENTRY, importClosure(ROW_CLAIM_ENTRY, rules), copyRoot);
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args],
    { cwd: copyRoot, env: sandboxGitEnv(), stdio: "pipe" });
  mkdirSync(join(copyRoot, dirname(SESSIONS_JSON)), { recursive: true });
  writeFileSync(join(copyRoot, SESSIONS_JSON), DRAINED_SESSIONS_TEXT);
  git("init", "--quiet");
  git("config", "maintenance.auto", "false");
  git("config", "gc.auto", "0");
  git("add", "-A");
  git("commit", "--quiet", "-m", "copy");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  return copy;
}

/**
 * Retries the whole removal while something is still writing: `rmSync`'s own `maxRetries` re-runs the `rmdir` without emptying the directory, so only a new removal sees an entry created after the scan. Without that retry a bare `rmSync` throws ENOTEMPTY while a writer is inside.
 * @param dir the fixture directory to remove
 */
function removeFixture(dir: string): void {
  for (let attempt = 1; ; attempt++) {
    if (removeOnce(dir, attempt)) return;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, TEARDOWN_PAUSE_MS);
  }
}

function removeOnce(dir: string, attempt: number): boolean {
  try {
    rmSync(dir, { recursive: true, force: true });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOTEMPTY" || attempt === TEARDOWN_ATTEMPTS) throw error;
    return false;
  }
}

function startObjectWriter(objects: string) {
  mkdirSync(objects, { recursive: true });
  return spawn(process.execPath, ["-e", GIT_WRITER, objects], { stdio: "ignore" });
}

function assertTeardownCompletes(dir: string, objects: string): void {
  for (const deadline = Date.now() + 5000; readdirSync(objects).length === 0; ) {
    assert.ok(Date.now() < deadline, "the writer never started, so this control would prove nothing");
  }
  removeFixture(dir);
  assert.equal(existsSync(dir), false, "the fixture is gone although a writer was inside it when removal began");
}

/**
 * The writer keeps creating files under the fixture's `.git` for a while, the shape of the detached maintenance child without depending on git's threshold.
 * Its sub-directories are made without `recursive`, which would re-create the fixture after the removal under test had finished.
 */
const GIT_WRITER = `
  const { writeFileSync, mkdirSync } = require("node:fs");
  const dir = process.argv[1];
  const until = Date.now() + 600;
  for (let i = 0; Date.now() < until; i++) {
    try {
      try { mkdirSync(dir + "/d" + (i % 7)); } catch (error) { if (error.code !== "EEXIST") throw error; }
      writeFileSync(dir + "/d" + (i % 7) + "/w" + i, "x");
    } catch (error) { process.exit(0); }
  }
`;

test("#2606 POSITIVE CONTROL: teardown completes while a writer is still creating files inside the fixture's `.git`", () => {
  const dir = mkdtempSync(join(tmpdir(), "row-claim-drain-"));
  const objects = join(dir, "checkout/.git/objects");
  const writer = startObjectWriter(objects);
  try {
    assertTeardownCompletes(dir, objects);
  } finally {
    writer.kill();
    removeFixture(dir);
  }
});

test("#2606: the fixture repo is created with auto-maintenance OFF, so no detached git child outlives its commit", () => {
  const dir = mkdtempSync(join(tmpdir(), "row-claim-drain-"));
  try {
    assertCopyHasMaintenanceOff(dir);
  } finally {
    removeFixture(dir);
  }
});

function assertCopyHasMaintenanceOff(dir: string): void {
  const { entry } = copyClosureAsRepo(join(dir, "checkout"));
  const config = (key: string) => execFileSync("git", ["config", "--get", key], { cwd: join(dir, "checkout"), env: sandboxGitEnv(), encoding: "utf8" }).trim();
  assert.ok(entry.startsWith(dir), "the copy is the one this test built");
  assert.equal(config("maintenance.auto"), "false");
  assert.equal(config("gc.auto"), "0");
}


test("#2324 (3): THE COMMAND -- `row-claim claim` by a drained role refuses naming the drain; a failed cycle lifts it", () => {
  assert.deepEqual(drainedRoles(DRAINED_SESSIONS), STANDING, "the roster the CLI's copy carries is what marks them");
  const drained = claimProcess("worker-judge", null);
  assert.match(drained.stdout, /NOT CLAIMED: worker-judge is DRAINED/, `got stdout ${drained.stdout} stderr ${drained.stderr}`);
  assert.equal(drained.status, 1);

  const failed = `${JSON.stringify({ role: "worker-4", row: 1, at: 1, rows: [1], clean: false, why: "fixture" })}\n`;
  const lifted = claimProcess("worker-judge", failed);
  assert.ok(!/DRAINED/.test(lifted.stdout), `the ledger's failed line lifts the drain in the CLI too; got ${lifted.stdout}`);

  const spare = claimProcess("worker-4", null);
  assert.ok(!/DRAINED/.test(spare.stdout), `a spare is not drained; got ${spare.stdout}`);
});
