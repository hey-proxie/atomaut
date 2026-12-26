// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the tracker here is the fake code host, and the only `gh` is a stub on PATH for the process cases (the first-wave read, the CLI); nothing imported reaches the real one
import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FIXTURE_DIR, deliver, route, withSpareInstances, engineerEligibility, EXIT, DRAINED_SEEN, activeDrain, drainedRoles, drainInForce, cyclesReport, rowOfOrder, CLEAN_CYCLES_TARGET, readSpareCycles, sparePathsFrom, spareRoles, drainReason, forgetActivation, agents, STANDING, WAKE_ENTRY, ALL_IDLE, ROW_ORDER, DRAINED_SESSIONS, DRAINED_SESSIONS_TEXT, DRAINED_ROSTER, CLEAN_CYCLE, FAILED, reading, drainDependencies,withoutDrainField, recordingHerdr } from "./drain-roster-fixture.ts";
import { PROJECT } from "./drain-roster-fixture.ts";
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import { committedProject } from "../../lib/git/project-git.test.support.ts";
import { asProgram, inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import { main } from "../../wake.ts";
import { pathToFileURL } from "node:url";
import type { RefusedRoute, SpareRoster } from "./wake-drain.types.ts";

after(standInForFile(committedProject(PROJECT)));
after(() => rmSync(FIXTURE_DIR, { recursive: true, force: true }));
afterEach(() => forgetActivation());

test("#2505: the drain reader finds the mark in a roster that has one, and finds none in the same roster without it", () => {
  const directory = mkdtempSync(join(tmpdir(), "wake-drain-reader-"));
  try {
    assertDrainReaderFinds(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertDrainReaderFinds(directory: string): void {
  assert.deepEqual(drainedRoles(DRAINED_SESSIONS), STANDING, "the fixture marks exactly the three standing engineers");
  assert.deepEqual(drainedRoles(withoutDrainField(directory)), []);
  assert.deepEqual(DRAINED_ROSTER, STANDING, "and lists them, in file order, ahead of the family");
}


test("#2324: a spare is never marked drained", () => {
  const spares = (JSON.parse(DRAINED_SESSIONS_TEXT) as SpareRoster).live.filter((entry) => entry.spare === true).map((entry) => entry.name);
  assert.ok(spares.length > 0, "POSITIVE CONTROL: the roster has a spare, or the emptiness below is two empty lists agreeing");
  assert.deepEqual(spares.filter((r) => drainedRoles(DRAINED_SESSIONS).includes(r)), [], "a spare is disposable and is ended by the teardown; draining one would leave no role to spawn into");
  assert.deepEqual(spareRoles(DRAINED_SESSIONS).filter((r) => drainedRoles(DRAINED_SESSIONS).includes(r)), []);
});

test("#2324 (1) ACCEPTANCE: all three standing engineers IDLE and drained -> `deliver` starts a spare, prompting no standing one", () => {
  const herdr = recordingHerdr();
  const drained = activeDrain({ cycles: "x", read: reading(""), sessions: DRAINED_SESSIONS });
  const got = deliver([ROW_ORDER], { agents: ALL_IDLE, roster: DRAINED_ROSTER }, { run: herdr.run, ...drainDependencies(drained) });

  assert.deepEqual(got.sent, ["worker-2131 <- engineers/ready-row-unclaimed/2131 (STARTED sonnet/high)"]);
  assert.deepEqual(got.refused, []);
  assert.equal(herdr.said("agent prompt").length, 1);
  assert.ok(herdr.said("agent prompt")[0].includes("agent prompt worker-2131 "), "the one prompt went to the spare");
  assert.deepEqual(herdr.said("/clear"), [], "no standing engineer was cleared, let alone prompted");
});

test("#2324 (1) POSITIVE CONTROL: the same fixture with the `drain` field REMOVED prompts the idle standing engineer", () => {
  const directory = mkdtempSync(join(tmpdir(), "wake-drain-"));
  try {
    assertUndrainedStandingPrompted(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertUndrainedStandingPrompted(directory: string): void {
  const herdr = recordingHerdr();
  const drained = activeDrain({ cycles: "x", read: reading(""), sessions: withoutDrainField(directory) });
  assert.deepEqual(drained, [], "nothing else changed: the field is the only difference");
  const got = deliver([ROW_ORDER], { agents: ALL_IDLE, roster: DRAINED_ROSTER }, { run: herdr.run, ...drainDependencies(drained) });

  assert.deepEqual(got.sent, ["worker-capture <- engineers/ready-row-unclaimed/2131"],
    "the first idle standing engineer takes it, exactly as before this row");
  assert.deepEqual(herdr.said("workspace create"), [], "and nothing was spawned");
}


test("#2324: with every spare taken, the drained three are STILL not offered the row, and the refusal names the drain", () => {
  const herdr = recordingHerdr();
  const spares = ["worker-4", "worker-5", "worker-6", "worker-7", "worker-8"];
  const everyone = agents(Object.fromEntries([...DRAINED_ROSTER, ...spares].map((r) => [r, STANDING.includes(r) ? "idle" : "working"])));
  const routed = route("engineers", everyone, { roster: withSpareInstances(DRAINED_ROSTER, everyone), ineligibleReason: engineerEligibility({ drained: drainedRoles(DRAINED_SESSIONS) }) });
  assert.match(String((routed as RefusedRoute).refusal), /no engineer is idle and allowed to claim \(worker-capture=drained \(#2324\), worker-judge=drained \(#2324\), worker-tooling=drained \(#2324\), worker-4=working/);
  assert.ok(String((routed as RefusedRoute).refusal).includes(DRAINED_SEEN));

  const got = deliver([ROW_ORDER], { agents: everyone, roster: DRAINED_ROSTER }, { run: herdr.run, ...drainDependencies(drainedRoles(DRAINED_SESSIONS)) });
  assert.deepEqual(got.sent, ["worker-2131 <- engineers/ready-row-unclaimed/2131 (STARTED sonnet/high)"]);
  assert.ok(herdr.said("agent prompt").every((line) => line.includes("worker-2131")),
    "the row falls to the new instance, never to a drained engineer");
});
test("#2324 (2): a drained role holding a row still receives the orders about THAT row; only a new-row order skips it", () => {
  const herdr = recordingHerdr();
  const aboutItsRow = { session: "worker-judge", cause: "review-verdict", causeKey: "worker-judge/review-verdict/2100",
    prompt: "PR #2100 has CHANGES_REQUESTED." };
  const got = deliver([aboutItsRow, ROW_ORDER], { agents: ALL_IDLE, roster: DRAINED_ROSTER }, { run: herdr.run, ...drainDependencies(drainedRoles(DRAINED_SESSIONS)) });

  assert.deepEqual(got.sent, [
    "worker-judge <- worker-judge/review-verdict/2100",
    "worker-2131 <- engineers/ready-row-unclaimed/2131 (STARTED sonnet/high)",
  ], "the named order reached the drained engineer; the pool order went to a spare");
  assert.deepEqual(got.refused, []);
});

test("#2324: drainInForce -- in force until the NEWEST line fails, and an empty ledger is in force", () => {
  assert.equal(drainInForce([]), true, "nothing has failed, and nothing else would ever start the count");
  assert.equal(drainInForce([{ clean: true }, { clean: true }]), true);
  assert.equal(drainInForce([{ clean: true }, { clean: false }]), false);
  assert.equal(drainInForce([{ clean: false }, { clean: true }]), true, "the MOST RECENT line decides, not the worst");
});

test("#2324 (4) ACCEPTANCE: with the last ledger line `clean: false` the same fixture prompts the standing engineer", () => {
  const herdr = recordingHerdr();
  const lifted = activeDrain({ cycles: "x", read: reading(`${CLEAN_CYCLE}\n${FAILED}\n`), sessions: DRAINED_SESSIONS });
  assert.deepEqual(lifted, [], "the drain lifted itself: nobody edited sessions.json");
  const got = deliver([ROW_ORDER], { agents: ALL_IDLE, roster: DRAINED_ROSTER }, { run: herdr.run, ...drainDependencies(lifted) });

  assert.deepEqual(got.sent, ["worker-capture <- engineers/ready-row-unclaimed/2131"]);
  assert.deepEqual(herdr.said("workspace create"), []);
  assert.deepEqual(activeDrain({ cycles: "x", read: reading(`${FAILED}\n${CLEAN_CYCLE}\n`), sessions: DRAINED_SESSIONS }), STANDING);
});

test("#2324: an unreadable ledger line is a FAILED cycle, so it lifts the drain instead of hiding behind the last clean one", () => {
  assert.deepEqual(activeDrain({ cycles: "x", read: reading(`${CLEAN_CYCLE}\nnot json\n`), sessions: DRAINED_SESSIONS }), []);
});
test("#2324: rowOfOrder reads the row from the pool order's causeKey, and only from that shape", () => {
  assert.equal(rowOfOrder(ROW_ORDER), 2131);
  assert.equal(rowOfOrder({ causeKey: "engineers/draft-awaiting-verdict/2131x" }), null);
});
test("#2324: an order the standing path takes is never prechecked -- the precheck is the SPAWN's, not `route`'s", () => {
  const herdr = recordingHerdr();
  let asked = 0;
  const got = deliver([ROW_ORDER], { agents: ALL_IDLE, roster: DRAINED_ROSTER }, { run: herdr.run, claimable: () => { asked += 1; return "no"; } });
  assert.deepEqual(got.sent, ["worker-capture <- engineers/ready-row-unclaimed/2131"]);
  assert.equal(asked, 0, "no lookup was paid for an order a standing engineer took");
});

test("#2324 (6): an EMPTY ledger is not printed as 0 -- it exits non-zero and says nothing was counted", () => {
  const got = cyclesReport([], STANDING);
  assert.notEqual(got.exit, 0);
  assert.equal(got.stdout, "");
  assert.match(got.stderr, /ledger is EMPTY/);
  assert.match(got.stderr, new RegExp(`NOT 0 of ${CLEAN_CYCLES_TARGET}`));
});

test("#2324 (6): a non-empty ledger prints the run length, the last line and the drain's state", () => {
  const ledger = [JSON.parse(FAILED), JSON.parse(CLEAN_CYCLE), JSON.parse(CLEAN_CYCLE)];
  const got = cyclesReport(ledger, STANDING);
  assert.equal(got.exit, 0);
  assert.match(got.stdout, /clean cycles in the current run: 2 of 20\n/);
  assert.ok(got.stdout.includes(`last ledger line: ${JSON.stringify(ledger[2])}`));
  assert.match(got.stdout, /drain: IN FORCE on worker-capture, worker-judge, worker-tooling/);
  const broken = cyclesReport([...ledger, JSON.parse(FAILED)], STANDING);
  assert.match(broken.stdout, /clean cycles in the current run: 0 of 20/, "a failure resets the run to a REAL zero");
  assert.match(broken.stdout, /drain: LIFTED/);
});

const runCycles = (directory: string) => {
  const commandArguments = ["--cycles", `--ledger=${join(directory, "wake-ledger")}`];
  return inProcess(asProgram(pathToFileURL(WAKE_ENTRY), commandArguments, () => main(() => "")), { HOME: directory });
};

test("#2324 (6): THE COMMAND -- `wake.ts --cycles` on an empty ledger exits non-zero, and reads the ledger the teardown writes", async () => {
  const directory = mkdtempSync(join(tmpdir(), "wake-cycles-"));
  try {
    await assertCyclesCommandCounts(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

async function assertCyclesCommandCounts(directory: string): Promise<void> {
  const empty = await runCycles(directory);
  assert.equal(empty.status, EXIT.ATTENTION);
  assert.match(empty.stderr, /ledger is EMPTY/);
  assert.equal(empty.stdout, "", "no `0` was printed");

  writeFileSync(sparePathsFrom(join(directory, "wake-ledger")).cycles, `${CLEAN_CYCLE}\n${CLEAN_CYCLE}\n${CLEAN_CYCLE}\n`);
  const counted = await runCycles(directory);
  assert.equal(counted.status, 0);
  assert.match(counted.stdout, /clean cycles in the current run: 3 of 20/);
  const sparePaths = sparePathsFrom(join(directory, "wake-ledger"));
  assert.deepEqual(readSpareCycles(sparePaths.cycles).length, 3);
}


test("#2324 (3): a drained role is refused with a reason that NAMES the drain, and says what still reaches it", () => {
  const reason = drainReason("worker-judge", STANDING);
  assert.ok(reason);
  assert.match(reason as string, /worker-judge is DRAINED/);
  assert.match(reason as string, /"drain": true/);
  assert.match(reason as string, /sessions\.json/);
  assert.match(reason as string, /rework and review orders on a row you hold still reach you/);
});

test("#2324 (3) POSITIVE CONTROLS: a spare and an undrained role are not refused, and neither is anyone once the drain lifted", () => {
  assert.equal(drainReason("worker-4", STANDING), null, "a spare is not marked drain");
  assert.equal(drainReason("orchestrator", STANDING), null);
  assert.equal(drainReason("worker-judge", []), null, "the drain lifts itself: `activeDrain` returns none after a failed cycle");
});
