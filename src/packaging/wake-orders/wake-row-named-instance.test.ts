// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `gh` and `herdr` here is an injected `run` seam and the registry lives in a temp directory; nothing imported spawns the real one
/**
 * #2469: an engineer spawned for row N is `worker-N` (`ceo`'s ruling on #2407, section 2). The allocator used to
 * hand out the LOWEST free counter, and a counter name was reused across unrelated rows (`worker-4` held six), so
 * nobody reading the ledger or a herdr list could tell which row a name meant. A spare holds ONE row (#2407), so
 * the row is the name.
 *
 * Its own file, and not a block in `wake-spare-family.test.ts`, so the row's Acceptance is one command that names
 * exactly this. Every fact read here -- herdr, GitHub, the cycle ledger, the registry -- is injected or a temp file.
 *
 * WHERE THE POSITIVE CONTROLS ARE, because "refused" and "not renamed" are absences that pass against a function
 * that does nothing: the taken-address cases each run beside the SAME call with the address free (which spawns),
 * and the counter-named case runs beside a spawn in the same tick that does start a row-named instance.
 */
import { test, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deliver } from "../../wake/fyi-queue.ts";
import { spawnableRole, spareLabelForRow, engineerRoles } from "../../wake/pull-request-spawn-orders.ts";
import { withSpareInstances } from "../../wake/exit-and-limits.ts";
import { spareInstances, isSpareRole } from "../../wake/merge-queue-wait.ts";
import { endFinishedSpares } from "../../wake/ci-class-and-spares.ts";
import { readSpareCycles, sparePathsFrom } from "../../wake/session-endings.ts";
import { consecutiveClean, rowOfOrder } from "../../wake/release-line-and-seats.ts";
import { registerSpawn } from "../../wake/fyi-delivery-and-limits.ts";
import { isLiveSession, familyNumber, unknownSessionLabels } from "../../pulls/arm-pr-program.ts";
import { laneReason, runnerReason } from "../../row-claim/runner-rule.ts";
import { labelAfterCreate } from "../../pulls/pr-open.ts";
import { startedPanes } from "../started-programs/started-pane.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { ListedSeat, RouteRefusal } from "../index.types.ts";
import type { SpawnableRoleOutcome, SpawnedRole, SpawnRefusalOutcome } from "./wake-row-named-instance.test.types.ts";

beforeEach(() => substituteCodeHost(createFakeCodeHost()));
afterEach(() => forgetActivation());

const agents = (spec: Record<string, string>) =>
  Object.entries(spec).map(([label, status]) => ({ label, status }));
const STANDING = ["worker-capture", "worker-judge", "worker-tooling"];
const REAL_ROSTER = engineerRoles();
const orderFor = (row: number) => ({
  session: "engineers",
  cause: "ready-row-unclaimed",
  causeKey: `engineers/ready-row-unclaimed/${row}`,
  prompt: `Ready row #${row} is unclaimed. Claim it with \`--session=<you>\`.`,
});
/** The standing three working and nothing else: the real roster lists no spare, so any spawn is a family spawn. */
const STANDING_BUSY = agents(Object.fromEntries(STANDING.map((r) => [r, "working"])));

test("#2469 ACCEPTANCE (1): spawning for two different rows names two instances worker-<row>, and the names differ", () => {
  const names = [2469, 2470].map((row) => {
    const herdr = recordingHerdr();
    const got = deliver([orderFor(row)], { agents: STANDING_BUSY, roster: REAL_ROSTER }, { run: herdr.run });
    assert.deepEqual(got.refused, [], `row #${row} was not refused`);
    assert.equal(herdr.said("workspace create").length, 1, `row #${row} started one workspace`);
    const label = /--label (\S+) /.exec(herdr.said("workspace create")[0])?.[1];
    assert.equal(got.sent[0].split(" ", 1)[0], label, "and the order is delivered to the instance that was started");
    return label;
  });
  assert.deepEqual(names, ["worker-2469", "worker-2470"]);
  assert.notEqual(names[0], names[1]);
});

test("#2469 (1): the name does not depend on WHICH counter numbers are busy -- it is the row's on a bare tick and a crowded one", () => {
  const crowded = agents({ ...Object.fromEntries(STANDING.map((r) => [r, "working"])),
    ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`worker-${i + 4}`, "working"])) });
  for (const tick of [STANDING_BUSY, crowded]) {
    assert.deepEqual(spawnableRole(orderFor(2469), tick, { roster: REAL_ROSTER }), { role: "worker-2469" });
  }
});

test("#2469 (1): the pure naming -- row in, address out, and none where the family could not recognise it", () => {
  assert.equal(spareLabelForRow({ row: 2469 }), "worker-2469");
  assert.equal(spareLabelForRow({ row: 4 }), "worker-4", "the family's own `from` is a valid row");
  assert.equal(spareLabelForRow({ row: 3 }), null, "worker-3 is below the family, so no reader would route to it");
  assert.equal(spareLabelForRow({ row: null }), null, "no row, no name");
  assert.equal(spareLabelForRow({ row: 2469, families: [] }), null, "no declared family, no name");
  assert.equal(familyNumber("worker-2469"), 2469);
  assert.ok(isLiveSession("worker-2469"));
});

test("#2469 (1): an order that names no row gets a refusal that says so, and starts nothing", () => {
  const unrowed = { ...orderFor(1), causeKey: "engineers/ready-row-unclaimed/none" };
  assert.equal(rowOfOrder(unrowed), null, "the fixture really is unparseable");
  const got = spawnableRole(unrowed, STANDING_BUSY, { roster: REAL_ROSTER });
  assert.match((got as RouteRefusal).refusal, /names no row a spare could be named for/);
  const herdr = recordingHerdr();
  deliver([unrowed], { agents: STANDING_BUSY, roster: REAL_ROSTER }, { run: herdr.run });
  assert.deepEqual(herdr.said("workspace create"), []);
});

test("#2469 ACCEPTANCE (5b): every reader of a family name gives the same answer at 2407 as at 9, and refuses what is outside", () => {
  const big = "worker-2407";
  assert.equal(familyNumber(big), 2407, "familyNumber: any canonical integer from `from`");
  assert.equal(isLiveSession(big), true, "isLiveSession: arm-pr's live check, unknownSessionLabels, laneReason, pr-open's owner");
  assert.deepEqual(unknownSessionLabels([`session:${big}`]), [], "unknownSessionLabels does not report it");
  assert.ok(String(laneReason(["ready", `lane:${big}`], "worker-5")).includes(`${big}'s lane`), "laneReason reserves the row for it");
  assert.equal(runnerReason(["ready", `runner:${big}`], big), null, "runnerReason compares strings and reads no roster");
  assert.deepEqual(labelAfterCreate("create", ["--head", "agent/x-2407"], { owner: big, branch: null }),
    [["fake-label", `session:${big}`, "", "--head", "agent/x-2407"]], "pr-open labels a PR from its tree (the label step the code host builds for `session:<name>`; its real argument list is plugins/github/rows/pulls/pullwork-rows.test.ts)");
  assert.equal(isSpareRole(big), true, "isSpareRole: the router's pool and row-claim's second-row refusal");
  assert.deepEqual(withSpareInstances([], agents({ "worker-9": "idle", [big]: "idle", "worker-10": "idle" })),
    ["worker-9", "worker-10", big], "withSpareInstances orders NUMERICALLY, so a four-digit name sorts last, not first");
  for (const outside of ["worker-3", "worker-02407", "worker-2407x", "worker-capture-2407"]) {
    assertOutsideTheFamily(outside);
  }
});

function assertOutsideTheFamily(name: string) {
  assert.equal(isLiveSession(name), false, name);
  assert.equal(isSpareRole(name), false, name);
  assert.equal(familyNumber(name), null, name);
}

test("#2469 ACCEPTANCE (2): an instance running as worker-4 is not renamed, and an order naming it is still delivered", () => {
  const running = agents({ ...Object.fromEntries(STANDING.map((r) => [r, "working"])), "worker-4": "idle" });
  assert.deepEqual(withSpareInstances(REAL_ROSTER, running), [...REAL_ROSTER, "worker-4"]);
  const named = { ...orderFor(2469), session: "worker-4", causeKey: "worker-4/review-answer/2469" };
  const herdr = recordingHerdr();
  const got = deliver([named], { agents: running, roster: REAL_ROSTER }, { run: herdr.run });
  assert.deepEqual(got.sent, ["worker-4 <- worker-4/review-answer/2469 (no clear)"]);
  assert.deepEqual(got.refused, []);
  assert.deepEqual(herdr.said("workspace create"), [], "delivered to the running instance, not to a new one");
  assert.deepEqual(herdr.said("rename"), []);
  assert.deepEqual(spareInstances(running), ["worker-4"]);
  const busy = agents({ ...Object.fromEntries(STANDING.map((r) => [r, "working"])), "worker-4": "working" });
  const control = recordingHerdr();
  assert.deepEqual(deliver([orderFor(2469)], { agents: busy, roster: REAL_ROSTER }, { run: control.run }).sent,
    ["worker-2469 <- engineers/ready-row-unclaimed/2469 (STARTED sonnet/high)"]);
});

const T0 = Date.UTC(2026, 8, 25, 12, 0, 0);
const HOUR = 3_600_000;

test("#2469 ACCEPTANCE (3): the ledger line's role is worker-<row>, and consecutiveClean counts lines, not names", () => {
  const directory = mkdtempSync(join(tmpdir(), "wake-rownamed-"));
  try {
    assertEndedCycleNamesRow(directory);
    assertConsecutiveCleanCountsLines(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertEndedCycleNamesRow(directory: string) {
  const ledger = join(directory, "spare-cycles");
  const got = endedCycle("worker-2469", 2469, ledger);
  assert.deepEqual(got.ended.map((c) => c.role), ["worker-2469"]);
  const [line] = readSpareCycles(ledger);
  assert.equal(line.role, "worker-2469");
  assert.deepEqual([line.row, line.rows, line.clean], [2469, [2469], true]);
  assert.match(line.why, /session:worker-2469/, "and the reason names the address too");
}

function assertConsecutiveCleanCountsLines(directory: string) {
  const ledger = join(directory, "spare-cycles");
  assert.deepEqual(consecutiveClean(readSpareCycles(ledger)), { run: 1, empty: false });
  endedCycle("worker-4", 2400, ledger);
  assert.deepEqual(readSpareCycles(ledger).map((c) => c.role), ["worker-2469", "worker-4"]);
  assert.deepEqual(consecutiveClean(readSpareCycles(ledger)), { run: 2, empty: false });
  writeFileSync(ledger, `${JSON.stringify({ role: "worker-9", row: 1, at: T0, clean: false, rows: [1, 2], why: "x" })}\n`,
    { flag: "a" });
  assert.deepEqual(consecutiveClean(readSpareCycles(ledger)), { run: 0, empty: false });
}

/**
 * One instance that finished its row, ended as `wake-spare-family.test.ts` ends one.
 * @param label the address of the instance, such as worker-2469
 * @param row the row the instance finished
 * @param ledger the file the cycle line is appended to
 */
function endedCycle(label: string, row: number, ledger: string) {
  const listed = agents({ [label]: "idle", "worker-tooling": "idle" });
  const run = (arguments_: string[]) => {
    if (arguments_.join(" ").endsWith("workspace list")) {
      return JSON.stringify({ result: { workspaces: listed.map((a, i) => ({ label: a.label,
        workspace_id: `w${i}`, agent_status: a.status })) } });
    }
    return "{}";
  };
  return endFinishedSpares(listed, {
    spares: spareInstances(listed), registry: { [label]: { spawnedAt: T0 - 5 * HOUR, rows: [row] } }, now: T0, run,
    heldRows: () => [], rowState: () => "CLOSED", worktrees: () => [],
    record: (c: unknown) => writeFileSync(ledger, `${JSON.stringify(c)}\n`, { flag: "a" }), warn: () => {},
  } as never);
}


test("#2469 ACCEPTANCE (4): a taken address is refused with the reason, for every status but the one route already offers", () => {
  for (const status of ["working", "blocked", "unknown"]) {
    assertTakenAddressRefuses(status);
  }
  const counterBusy = agents({ ...Object.fromEntries(STANDING.map((r) => [r, "working"])), "worker-4": "working" });
  assert.deepEqual(spawnableRole(orderFor(2469), counterBusy, { roster: REAL_ROSTER }), { role: "worker-2469" });
  assert.deepEqual(spawnableRole(orderFor(2469), STANDING_BUSY, { roster: REAL_ROSTER }), { role: "worker-2469" });
});

function assertTakenAddressRefuses(status: string) {
  const taken = agents({ ...Object.fromEntries(STANDING.map((r) => [r, "working"])), "worker-2469": status });
  const got = spawnableRole(orderFor(2469), taken, { roster: REAL_ROSTER }) as SpawnableRoleOutcome;
  assert.equal(got.role, undefined, `a ${status} worker-2469 is not spawned into`);
  assert.match(String(got.refusal), /"worker-2469" is the address row #2469 would be named/);
  assert.ok(String(got.refusal).includes(`already holds a process (${status})`), "and it says which status holds it");
  assert.ok(String(got.refusal).includes("B2"), "and why one address is one process");
  assertTakenAddressStartsNothing(taken, status);
}

function assertTakenAddressStartsNothing(taken: ListedSeat[], status: string) {
  const herdr = recordingHerdr();
  const sent = deliver([orderFor(2469)], { agents: taken, roster: REAL_ROSTER }, { run: herdr.run });
  assert.deepEqual(herdr.said("workspace create"), [], `no second workspace under one label (${status})`);
  assert.deepEqual(sent.sent, []);
  assert.match(sent.refused[0], /already holds a process/);
}

/** A `herdr` that records every call and answers `workspace create` as the live org did on 2026-09-23. */
function recordingHerdr() {
  const calls: string[][] = [];
  const pane = startedPanes();
  const run = (arguments_: string[]) => {
    calls.push(arguments_);
    const answered = pane(arguments_);
    if (answered !== null) return answered;
    if (arguments_.join(" ").includes("workspace create")) {
      return JSON.stringify({ result: { root_pane: { pane_id: "wB:p1" }, workspace: { workspace_id: "wB" } } });
    }
    return "{}";
  };
  return { run, said: (verb: string) => calls.map((c) => c.join(" ")).filter((s) => s.includes(verb)) };
}


test("#2469 (4b): a drained address is not spawned into either, and an IDLE holder is offered the order instead", () => {
  const got = spawnableRole(orderFor(2469), STANDING_BUSY, { roster: REAL_ROSTER, drained: ["worker-2469"] }) as SpawnRefusalOutcome;
  assert.match(String(got.refusal), /is drained/);
  const idle = agents({ ...Object.fromEntries(STANDING.map((r) => [r, "working"])), "worker-2469": "idle" });
  const herdr = recordingHerdr();
  const sent = deliver([orderFor(2469)], { agents: idle, roster: REAL_ROSTER }, { run: herdr.run });
  assert.deepEqual(sent.sent, ["worker-2469 <- engineers/ready-row-unclaimed/2469 (no clear)"]);
  assert.deepEqual(herdr.said("workspace create"), []);
});

test("#2469 ACCEPTANCE (7): a row reopened after its instance ended is given worker-<row> again, with a fresh registry entry", () => {
  const directory = mkdtempSync(join(tmpdir(), "wake-rownamed-"));
  try {
    const firstRole = assertFirstLifeRegistersRow(directory);
    assertSecondLifeStartsClean(directory, firstRole);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertFirstLifeRegistersRow(directory: string) {
  const paths = sparePathsFrom(join(directory, "ledger"));
  const first = spawnableRole(orderFor(2469), STANDING_BUSY, { roster: REAL_ROSTER }) as SpawnedRole;
  registerSpawn(paths, first.role, T0);
  assert.deepEqual(JSON.parse(readFileSync(paths.registry, "utf8"))["worker-2469"], { spawnedAt: T0, rows: [] });
  writeFileSync(paths.registry, "{}\n");
  return first.role;
}

function assertSecondLifeStartsClean(directory: string, firstRole: string) {
  const paths = sparePathsFrom(join(directory, "ledger"));
  const second = spawnableRole(orderFor(2469), STANDING_BUSY, { roster: REAL_ROSTER }) as SpawnedRole;
  assert.equal(second.role, firstRole);
  registerSpawn(paths, second.role, T0 + HOUR);
  assert.deepEqual(JSON.parse(readFileSync(paths.registry, "utf8"))["worker-2469"], { spawnedAt: T0 + HOUR, rows: [] },
    "a clean start: no rows carried over from the first life");
  assert.ok(!existsSync(paths.cycles), "and a clean teardown left nothing on the ledger to settle");
}
