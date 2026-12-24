// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `gh` here is a stub on PATH or an injected seam; nothing imported reaches the real one
/**
 * #2407: ONE INSTANCE, ONE ROW -- `row-claim`'s half (`ceo`, on the chairman's direction of 2026-09-24). The router's
 * half is `wake-one-row.test.ts`; "the offer alone is not the drain, the claim is the other half" (#2324) holds here
 * for the same reason: an instance told to claim the next Ready row by hand goes around any router.
 *
 * The fact arrives as `instance` -- what the instance holds or has held -- so `oneRowReason` and `claimRow` are called
 * with the roster they mean and read no host. The CLI reads it (`instanceNow`), which is what the last two tests drive as
 * a PROCESS: an injected seam is exactly what a deleted call goes around.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, existsSync, writeFileSync, chmodSync, readdirSync, copyFileSync } from "node:fs";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { oneRowReason } from "../row-claim/runner-rule.ts";
import { claimRow } from "../row-claim.ts";
import { REPO } from "../project/project-identity.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { fakeRow } from "../plugins/fakes/code-host-rows.ts";
import { watchedRows } from "../plugins/fakes/watched-rows.test.support.ts";
import { sparePathsFrom } from "../wake/session-endings.ts";
import { HOME_CHECKOUT } from "../project/project-config.ts";
import { copyToolAndProject, importClosure, toolFile } from "./copied-tool-fixture.ts";
import { connectionOf } from "./rows-by-label-fixtures.ts";

const ROW = 2407;
const REFUSAL = /one instance, one row/;

test("#2407 (3): a spare that holds or has held another row is refused, and the reason says what to do instead", () => {
  const reason = oneRowReason("worker-4", ROW, { spare: true, rows: [2378] });
  assert.ok(reason);
  assert.match(reason as string, REFUSAL);
  assert.match(reason as string, /worker-4 holds or has held #2378/);
  assert.match(reason as string, /this instance ends when #2378 closes and a new row gets a new instance/);
  assert.match(reason as string, /review and rework orders on the row you hold still reach you/);
  const several = oneRowReason("worker-4", ROW, { spare: true, rows: [2378, 2293, 2378] });
  assert.match(several as string, /#2378, #2293 /, "each row once, in the order held");
});

test("#2407 (3) POSITIVE CONTROLS: the same fixture is not refused with no other row, as a standing role, or on its own row", () => {
  assert.equal(oneRowReason("worker-4", ROW, { spare: true, rows: [] }), null, "a fresh instance takes the row it was spawned for");
  assert.equal(oneRowReason("worker-tooling", ROW, { spare: false, rows: [2378] }), null,
    "the standing three claim by hand until they retire: the rule keys on the roster's spare mark");
  assert.equal(oneRowReason("worker-4", ROW, { spare: true, rows: [ROW] }), null, "the row being claimed is not counted against itself");
  assert.equal(oneRowReason("worker-4", ROW, { spare: true, rows: [ROW, ROW] }), null);
});

afterEach(() => forgetActivation());

const noGh = (cmd: string): string => { throw new Error(`a claim reached \`${cmd}\` through its run: GitHub is the code host's`); };
const claimAs = (session: string, instance: { spare: boolean; rows: number[] }, { alreadyMine = false }: { alreadyMine?: boolean } = {}) => {
  claimFake(session, { alreadyMine });
  return claimRow(ROW, session, { run: noGh as never, moveStatus: () => ({ moved: true }), instance });
};
/**
 * The fake code host holding one row that is `ready` (or already the session's), which carries the claiming session's labels once the claim has written them. Its body and `blockedBy` reads fail: those
 * lookups return null and the claim's checks fail OPEN, which is what lets this fixture reach the one check under test without a seeded answer for each. `noGh` is the claim's `run`: it is for `git` and the
 * board snapshot, which `moveStatus` stands in for.
 * @param session the session that claims the row
 * @param options how the row starts
 * @param options.alreadyMine true when the row already carries this session's label and in-progress
 */
function claimFake(session: string, { alreadyMine = false } = {}) {
  const host = createFakeCodeHost();
  const { rowsWorld: world } = host;
  world.repo = REPO;
  world.rows.set(ROW, fakeRow(world, ROW, { title: "A row", labels: alreadyMine ? ["ready", `session:${session}`, "in-progress"] : ["ready"] }));
  for (const read of ["bodyAndLabelsOf", "blockedByOf"]) world.failures.set(read, new Error("simulated: this fixture answers no body and no blockedBy"));
  const watched = watchedRows(host);
  substituteCodeHost(watched.host);
  return { world, writes: () => watched.calls.filter((call) => ["setRowLabels", "editRowLabels", "postRowComment"].includes(call.op)) };
}

test("#2407 (3) ACCEPTANCE: `claimRow` refuses a spare's second row, naming the rule, and NOTHING is written", () => {
  const fake = claimFake("worker-4");
  const got = claimRow(ROW, "worker-4", { run: noGh as never, moveStatus: () => ({ moved: true }), instance: { spare: true, rows: [2378] } });
  assert.equal(got.claimed, false);
  assert.match((got as { reason: string }).reason, REFUSAL);
  assert.deepEqual(fake.writes(), [], "a refused claim leaves the row exactly as it found it");
  assert.deepEqual(fake.world.rows.get(ROW)!.labels, ["ready"]);
});

test("#2407 (3) POSITIVE CONTROLS through `claimRow`: a fresh spare claims, a standing role claims, and a spare RESUMING its own row claims", () => {
  assert.equal(claimAs("worker-4", { spare: true, rows: [] }).claimed, true, "the one row the instance is for");
  assert.equal(claimAs("worker-tooling", { spare: false, rows: [2378] }).claimed, true, "a standing role is not this rule's subject");
  assert.equal(claimAs("worker-4", { spare: true, rows: [2378, ROW] }, { alreadyMine: true }).claimed, true,
    "a row the instance already holds is not a NEW one, so it never reaches the rule -- even when it has held others");
  claimFake("worker-4");
  assert.equal(claimRow(ROW, "worker-4", { run: noGh as never, moveStatus: () => ({ moved: true }) }).claimed, true,
    "a caller that does not say is asked about nothing: the CLI is what asks");
});

const ROW_CLAIM_ENTRY = fileURLToPath(new URL("../row-claim.ts", import.meta.url));
const SESSIONS_JSON = ".agent-org/roles/sessions.json";
/**
 * `HELD_ROWS` is the connection's answer to the one by-label read the claim makes of `in-progress` rows, so it lists the rows the instance holds now, each with its session label.
 */
const GH_READY_ROW = `#!/bin/sh
case "$*" in
  *"api graphql"*"label=in-progress"*) printf '%s' "\${HELD_ROWS}" ;;
  *"api repos/"*"/issues/"*"/"*) exit 1 ;;
  *"api repos/"*"/issues/"*) printf '%s' '{"number":${ROW},"title":"A row","state":"open","labels":[{"name":"ready"}]}' ;;
  *) exit 1 ;;
esac
`;

const TEARDOWN_ATTEMPTS = 20;
const TEARDOWN_PAUSE_MS = 100;

/**
 * The writer is a separate process that keeps creating files under the fixture's `.git`, the shape of the detached maintenance child without depending on git's threshold.
 * Its sub-directory is made without `recursive`, because a recursive one would re-create the fixture after the removal under test had finished.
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
  const dir = mkdtempSync(join(tmpdir(), "row-claim-one-row-"));
  const objects = makeObjectsDir(dir);
  const writer = spawn(process.execPath, ["-e", GIT_WRITER, objects], { stdio: "ignore" });
  try {
    assertWriterStarts(objects);
    assertRemovalSurvivesWriter(dir);
  } finally {
    writer.kill();
    removeFixture(dir);
  }
});

function makeObjectsDir(dir: string): string {
  const objects = join(dir, "checkout/.git/objects");
  mkdirSync(objects, { recursive: true });
  return objects;
}

function assertWriterStarts(objects: string): void {
  for (const deadline = Date.now() + 5000; readdirSync(objects).length === 0; ) {
    assert.ok(Date.now() < deadline, "the writer never started, so this control would prove nothing");
  }
}

function assertRemovalSurvivesWriter(dir: string): void {
  removeFixture(dir);
  assert.equal(existsSync(dir), false, "the fixture is gone although a writer was inside it when removal began");
}

test("#2606: the fixture repo is created with auto-maintenance OFF, so no detached git child outlives its commit", () => {
  const dir = mkdtempSync(join(tmpdir(), "row-claim-one-row-"));
  try {
    const { entry } = copyClosureAsRepo(join(dir, "checkout"));
    assertAutoMaintenanceOff(dir, entry);
  } finally {
    removeFixture(dir);
  }
});

function assertAutoMaintenanceOff(dir: string, entry: string): void {
  const checkout = join(dir, "checkout");
  const config = (key: string) => execFileSync("git", ["config", "--get", key], { cwd: checkout, env: sandboxGitEnv(), encoding: "utf8" }).trim();
  assert.ok(entry.startsWith(dir), "the copy is the one this test built");
  assert.equal(config("maintenance.auto"), "false");
  assert.equal(config("gc.auto"), "0");
}

const refusedFor = (ran: ReturnType<typeof claimProcess>) => REFUSAL.test(ran.stdout);

/**
 * `row-claim claim 2407` as `session`, with the registry beside a wake ledger under HOME and `held` labelled on GitHub.
 * While a row is in review its label still names the instance, and no tick has recorded it yet; once it closes, the registry is the only account of it.
 * @param session the instance that runs the claim
 * @param options what the instance holds or has recorded
 * @param options.registry the registry file's entries for the instance, or null for no registry
 * @param options.held the row numbers the instance holds, each labelled on GitHub
 */
function claimProcess(session: string, { registry = null, held = [] }: { registry?: Record<string, unknown> | null; held?: number[] }) {
  const dir = mkdtempSync(join(tmpdir(), "row-claim-one-row-"));
  try {
    seedFixtureHome(dir, registry);
    return runClaimCli(dir, session, held);
  } finally {
    removeFixture(dir);
  }
}

function seedFixtureHome(dir: string, registry: Record<string, unknown> | null): void {
  writeFileSync(join(dir, "gh"), GH_READY_ROW);
  chmodSync(join(dir, "gh"), 0o755);
  if (registry !== null) {
    mkdirSync(join(dir, ".cache/atomaut"), { recursive: true });
    writeFileSync(sparePathsFrom(join(dir, ".cache/atomaut/wake-ledger")).registry, `${JSON.stringify(registry)}\n`);
  }
}

function runClaimCli(dir: string, session: string, held: number[]) {
  const { entry, env } = copyClosureAsRepo(join(dir, "checkout"));
  return spawnSync(process.execPath, [entry, "claim", String(ROW), `--session=${session}`], {
    encoding: "utf8",
    env: { ...sandboxGitEnv(), ...env, HOME: dir, PATH: `${dir}:${process.env.PATH ?? ""}`, A11Y_POLICY_LAUNCH_REASON: "#2407 drives the CLI",
      HELD_ROWS: connectionOf(held.map((number) => ({ number, labels: [`session:${session}`, "in-progress"] }))) },
  });
}

/**
 * The whole removal is retried while something is still writing, because `rmSync`'s own `maxRetries` re-runs `rmdir` without emptying the directory again (measured on Node 22.22.1), so a file written after the scan fails every retry.
 * Only running the whole removal again sees the new entry.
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

/**
 * The copy is of the working tree, so a mutation made there is the one under test, and it is a repo of its own, since the CLI refuses when it cannot ask whether its rule is current and an acceptance clone has no `origin/main`.
 * The fixture repo never auto-maintains, because `git commit` forks a detached maintenance child once a repo holds 100 loose objects, and that child can write into `.git` while the removal runs.
 * The rule directory is reached by a string that `localImports` cannot read.
 * @param copyRoot the directory the copy of the tool and project is made in
 */
function copyClosureAsRepo(copyRoot: string): { entry: string; env: Record<string, string> } {
  const rules = readdirSync(toolFile("src/row-claim")).map((name) => toolFile(`src/row-claim/${name}`));
  const copy = copyToolAndProject(ROW_CLAIM_ENTRY, importClosure(ROW_CLAIM_ENTRY, rules), copyRoot);
  mkdirSync(join(copyRoot, dirname(SESSIONS_JSON)), { recursive: true });
  copyFileSync(join(HOME_CHECKOUT, SESSIONS_JSON), join(copyRoot, SESSIONS_JSON));
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args],
    { cwd: copyRoot, env: sandboxGitEnv(), stdio: "pipe" });
  git("init", "--quiet");
  git("config", "maintenance.auto", "false");
  git("config", "gc.auto", "0");
  git("add", "-A");
  git("commit", "--quiet", "-m", "copy");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  return copy;
}

test("#2407 (1) THE COMMAND: an instance through claim, review and close is refused a second claim -- from the labels AND from the registry", () => {
  const inReview = claimProcess("worker-9", { held: [2378] });
  assert.match(inReview.stdout, /NOT CLAIMED: one instance, one row: worker-9 holds or has held #2378/, `stdout ${inReview.stdout} stderr ${inReview.stderr}`);
  assert.equal(inReview.status, 1);

  const closed = claimProcess("worker-9", { registry: { "worker-9": { spawnedAt: 1, rows: [2378] } } });
  assert.match(closed.stdout, /NOT CLAIMED: one instance, one row/, `the closed row is still a row this instance held; got ${closed.stdout}`);
  assert.equal(closed.status, 1);
});

test("#2407 (1) THE COMMAND, POSITIVE CONTROLS: a fresh instance, a standing role and another instance's registry line are not refused", () => {
  assert.equal(refusedFor(claimProcess("worker-9", {})), false, "a new instance: nothing held, nothing recorded");
  assert.equal(refusedFor(claimProcess("worker-9", { registry: { "worker-9": { spawnedAt: 1, rows: [] } } })), false,
    "registered at spawn with no row yet");
  assert.equal(refusedFor(claimProcess("worker-9", { registry: { "worker-8": { spawnedAt: 1, rows: [2378] } } })), false,
    "the registry line is keyed by the instance: a neighbour's row is not this one's");
  assert.equal(refusedFor(claimProcess("worker-tooling", { held: [2378], registry: { "worker-tooling": { spawnedAt: 1, rows: [2378] } } })),
    false, "a standing role holding a row and named in a registry is not a spare: the roster's mark decides");
  assert.equal(refusedFor(claimProcess("worker-9", { held: [ROW], registry: { "worker-9": { spawnedAt: 1, rows: [ROW] } } })), false,
    "resuming the instance's own row is not a second one");
});
