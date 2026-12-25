// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the tracker here is the fake code host, and the only `gh` is a stub on PATH for the process case; nothing imported reaches the real one
/**
 * The `row-claim claim` command for a drained role, and the teardown of the fixture repository it runs in: the cases of `drain-claim.test.ts` that need real programs.
 * ONE CLAIM RUNS AS A PROCESS, the refusal, so the command's wiring from its entry to the drain is run on the real thing. The others call `runCommand`, what that process runs past its guards.
 */
import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FIXTURE_DIR, drainedRoles, forgetActivation, STANDING, DRAINED_SESSIONS } from "./drain-roster-fixture.ts";
import { readyRow } from "./drain-claim-row.test.support.ts";
import { claimProcess, writeStubGh, writeCycleLedger, copyClosureAsRepo, removeFixture, startObjectWriter, assertTeardownCompletes, gitConfigOf } from "./drain-claim-cli.test.support.ts";

const { runCommand } = await import("../../row-claim.ts");

after(() => rmSync(FIXTURE_DIR, { recursive: true, force: true }));
afterEach(() => forgetActivation());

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
  assert.ok(entry.startsWith(dir), "the copy is the one this test built");
  assert.equal(gitConfigOf(join(dir, "checkout"), "maintenance.auto"), "false");
  assert.equal(gitConfigOf(join(dir, "checkout"), "gc.auto"), "0");
}

/**
 * What the command says of a claim of row 2324 by `session`, run in this process past `main`'s guards on a host whose `HOME` holds `ledger`.
 * The stub `gh` is first on `PATH`, so a call the fake code host does not take cannot reach the real one.
 * @param session the session that claims the row
 * @param ledger the cycle ledger's text, or `null` to write none
 */
function claimHere(session: string, ledger: string | null): { stdout: string; status: unknown } {
  const dir = mkdtempSync(join(tmpdir(), "row-claim-drain-"));
  try {
    return claimOnHost(dir, session, ledger);
  } finally {
    removeFixture(dir);
  }
}

function claimOnHost(dir: string, session: string, ledger: string | null): { stdout: string; status: unknown } {
  writeStubGh(dir);
  if (ledger !== null) writeCycleLedger(dir, ledger);
  readyRow(session, { alreadyMine: false });
  return withEnvironment({ HOME: dir, PATH: `${dir}:${process.env.PATH ?? ""}` }, () => outcomeOf(["claim", "2324", `--session=${session}`]));
}

function withEnvironment<Result>(over: { HOME: string; PATH: string }, run: () => Result): Result {
  const before = { HOME: process.env.HOME, PATH: process.env.PATH };
  try {
    Object.assign(process.env, over);
    return run();
  } finally {
    Object.assign(process.env, before);
  }
}

function outcomeOf(argv: string[]): { stdout: string; status: unknown } {
  const said: string[] = [];
  return silencing(said, () => ({ status: commandStatus(argv), stdout: said.join("") }));
}

function silencing<Result>(said: string[], run: () => Result): Result {
  const write = process.stdout.write;
  try {
    process.stdout.write = ((chunk: unknown) => said.push(String(chunk)) > 0) as typeof process.stdout.write;
    return run();
  } finally {
    process.stdout.write = write;
  }
}

/**
 * The exit code `runCommand` set for `argv`, which is put back to 0 so that it is not the test run's.
 * @param argv the command's arguments
 */
function commandStatus(argv: string[]): unknown {
  runCommand(argv);
  const status = process.exitCode ?? 0;
  process.exitCode = 0;
  return status;
}

test("#2324 (3): THE COMMAND -- `row-claim claim` by a drained role refuses naming the drain; a failed cycle lifts it", () => {
  assert.deepEqual(drainedRoles(DRAINED_SESSIONS), STANDING, "the roster the CLI's copy carries is what marks them");
  const drained = claimProcess("worker-judge");
  assert.match(drained.stdout, /NOT CLAIMED: worker-judge is DRAINED/, `got stdout ${drained.stdout} stderr ${drained.stderr}`);
  assert.equal(drained.status, 1);

  assert.match(claimHere("worker-judge", null).stdout, /NOT CLAIMED: worker-judge is DRAINED/, "the control: in this process too, the drain is in force with no ledger");
  const failed = `${JSON.stringify({ role: "worker-4", row: 1, at: 1, rows: [1], clean: false, why: "fixture" })}\n`;
  const lifted = claimHere("worker-judge", failed);
  assert.ok(!/DRAINED/.test(lifted.stdout), `the ledger's failed line lifts the drain in the CLI too; got ${lifted.stdout}`);

  const spare = claimHere("worker-4", null);
  assert.ok(!/DRAINED/.test(spare.stdout), `a spare is not drained; got ${spare.stdout}`);
});
