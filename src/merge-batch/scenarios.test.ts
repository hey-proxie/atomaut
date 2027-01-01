/**
 * The named cases of the simulated merge queue (HEY-643).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { candidateId } from "./candidate.ts";
import { nextGroup } from "./groups.ts";
import type { EntryOf } from "./scenarios.test.types.ts";
import { change, MATRIX, SCENARIOS } from "./scenarios.ts";
import { simulate } from "./simulator.ts";
import type { Entry, Scenario, Simulation } from "./simulator.types.ts";
import { SimulatedHost } from "./world.ts";

/** What landed, each of the `landings` as the numbers of its changes. */
const landed = ({ landed: landings }: Simulation): number[][] => landings.map(({ members }) => members.map(({ number }) => number));

const ofKind = <K extends Entry["kind"]>({ log }: Simulation, kind: K): EntryOf<K>[] => log.filter((entry): entry is EntryOf<K> => entry.kind === kind);

const groupsRun = (simulation: Simulation): number[][] => ofKind(simulation, "run").map(({ candidate }) => candidate.members.map(({ number }) => number));

const returns = (simulation: Simulation): unknown[] => ofKind(simulation, "returned").map(({ member, evidence }) => [member.number, evidence.with, evidence.test]);

test("three good changes are tested as one exact commit and land together", () => {
  const simulation = simulate({ required: MATRIX, bases: { main: "m0" }, pulls: [change(1), change(2), change(3), change(4)] });
  assert.deepEqual(landed(simulation), [[1, 2, 3], [4]]);
  const [first, second] = simulation.landed;
  assert.equal(first.id, candidateId("m0", ["h1", "h2", "h3"]));
  assert.equal(second.base, first.id);
  assert.deepEqual([simulation.runnerMinutes, simulation.minutes, simulation.waiting], [44, 24, []]);
});

test("a bad middle change is returned with what repeats it, and the others land", () => {
  const simulation = simulate(SCENARIOS["bad-middle"]);
  assert.deepEqual(landed(simulation), [[1, 3]]);
  assert.deepEqual(returns(simulation), [[2, [], "two breaks the build"]]);
  const [{ evidence }] = ofKind(simulation, "returned");
  assert.deepEqual([evidence.check, evidence.platform, evidence.candidate.base], ["gate", "ubuntu-latest", "m0"]);
  assert.equal(evidence.repeat, "git checkout m0 && git merge --no-ff h2 && pnpm test");
  assert.deepEqual(simulation.waiting, [{ number: 2, why: "returned to its worker" }]);
});

test("two changes that pass alone and fail together are reported as that; the first lands and the second returns", () => {
  const simulation = simulate(SCENARIOS.interaction);
  assert.deepEqual(returns(simulation), [[2, [1], "one and two disagree"]]);
  assert.deepEqual(landed(simulation), [[1, 3]]);
  assert.deepEqual(groupsRun(simulation), [[1, 2, 3], [1], [2], [3], [1, 2], [1, 3]]);
});

test("a pair that already passed alone on this base lands without another run", () => {
  const simulation = simulate({ ...SCENARIOS["bad-middle"], failing: [{ commits: ["h3"], test: "three" }] });
  assert.deepEqual(landed(simulation), [[1, 2]]);
  assert.deepEqual(groupsRun(simulation), [[1, 2, 3], [1], [2], [3], [1, 2]]);
});

test("a failure that needs all three names both others and returns the last", () => {
  const simulation = simulate({ ...SCENARIOS["bad-middle"], failing: [{ commits: ["h1", "h2", "h3"], test: "all three" }] });
  assert.deepEqual(returns(simulation), [[3, [1, 2], "all three"]]);
  assert.deepEqual(landed(simulation), [[1, 2]]);
});

test("a change that fails on one platform of the matrix does not land", () => {
  const simulation = simulate({ ...SCENARIOS["bad-middle"], failing: [{ commits: ["h2"], test: "paths", platform: "macos-latest" }] });
  assert.equal(ofKind(simulation, "returned")[0].evidence.platform, "macos-latest");
  assert.deepEqual(landed(simulation), [[1, 3]]);
});

test("a moved base refuses the pass of the old one, and the group is tested again on the new", () => {
  const simulation = simulate(SCENARIOS["base-update"]);
  assert.deepEqual(ofKind(simulation, "refused").map(({ reason }) => reason), ["the base or a head has changed"]);
  assert.deepEqual(simulation.landed.map(({ id, base }) => [id, base]), [[candidateId("m1", ["h1", "h2", "h3"]), "m1"]]);
  assert.equal(simulation.runnerMinutes, 44);
});

test("a failure on a base that has since moved blames no change", () => {
  const simulation = simulate({ ...SCENARIOS["base-update"], failing: [{ commits: ["h1"], test: "fixed on main" }], happenings: [{ at: 5, kind: "base", target: "main", commit: "m1" }] });
  assert.deepEqual(ofKind(simulation, "returned").map(({ evidence }) => evidence.candidate.base), ["m1"]);
});

test("a restart loses the run under way, which is paid for and run again", () => {
  const simulation = simulate(SCENARIOS.restart);
  assert.deepEqual(groupsRun(simulation), [[1, 2, 3], [1, 2, 3]]);
  assert.deepEqual(landed(simulation), [[1, 2, 3]]);
  assert.deepEqual([simulation.runnerMinutes, simulation.minutes], [32, 17]);
});

/** What a `simulation` came to: what landed on what, and what was returned or held. */
const outcome = (simulation: Simulation): unknown => ({ landed: simulation.landed.map(({ id }) => id), returns: returns(simulation), waiting: simulation.waiting });

/** Cut `scenario` after each of its writes in turn, and hold what it comes to against the uncut run. */
function assertRestartsChangeNothing(scenario: Scenario): void {
  const whole = simulate(scenario);
  const writes = Array.from({ length: whole.writes }, (_, index) => index + 1);
  for (const write of writes) assertSameCut(scenario, whole, write);
}

/** `scenario` cut after `write` comes to what `whole` did, and records each landing once. */
function assertSameCut(scenario: Scenario, whole: Simulation, write: number): void {
  const cut = simulate(scenario, { restartAfter: [write] });
  assert.deepEqual(outcome(cut), outcome(whole), `cut after write ${write}`);
  assert.equal(ofKind(cut, "landed").length, cut.landed.length, `cut after write ${write}`);
}

test("a restart after any write changes nothing of what lands, and repeats no landing", () => {
  for (const scenario of Object.values(SCENARIOS)) assertRestartsChangeNothing(scenario);
});

test("a landing made and not recorded is found on the branch and recorded, not made again", () => {
  const whole = simulate(SCENARIOS["flaky-runner"]);
  const beforeRecord = whole.writes - 1;
  const cut = simulate(SCENARIOS["flaky-runner"], { restartAfter: [beforeRecord] });
  assert.deepEqual(cut.log.slice(-3).map(({ kind }) => kind), ["landing", "restarted", "landed"]);
  assert.equal(cut.landed.length, 1);
});

test("a runner that fails once gets one rerun of the same candidate and blames no change", () => {
  const simulation = simulate(SCENARIOS["flaky-runner"]);
  assert.deepEqual(ofKind(simulation, "run").map(({ candidate }) => candidate.id), Array.from({ length: 2 }, () => candidateId("m0", ["h1", "h2", "h3"])));
  assert.deepEqual([returns(simulation), landed(simulation)], [[], [[1, 2, 3]]]);
});

test("a runner that fails twice stops the group, returns nothing to a worker, and lets the others go on", () => {
  const simulation = simulate({ ...SCENARIOS["broken-runner"], pulls: [change(1), change(2), change(3), change(4)] });
  assert.deepEqual(ofKind(simulation, "stopped").map(({ cause }) => cause), ["no runner took the job"]);
  assert.deepEqual([returns(simulation), landed(simulation)], [[], [[4]]]);
  assert.deepEqual(simulation.waiting.map(({ why }) => why), Array.from({ length: 3 }, () => "stopped: the runner failed twice"));
});

test("a push makes the approval stale: the change leaves the group until it is approved again, and then goes to the back", () => {
  const stale = simulate(SCENARIOS["stale-approval"]);
  assert.deepEqual(landed(stale), [[1, 3]]);
  assert.deepEqual(stale.waiting, [{ number: 2, why: "its approval is not for its head" }]);
  const approved = simulate({ ...SCENARIOS["stale-approval"], happenings: [{ at: 5, kind: "push", number: 2, head: "h2b" }, { at: 6, kind: "approve", number: 2 }] });
  assert.deepEqual(approved.landed.map(({ members }) => members.map(({ head }) => head)), [["h1", "h3", "h2b"]]);
});

test("an approval given for another head than the one pushed does not count", () => {
  const simulation = simulate({ required: MATRIX, bases: { main: "m0" }, pulls: [change(1, { approvedHead: "old" })] });
  assert.deepEqual([simulation.landed, simulation.log], [[], []]);
});

test("a change stacked on a failed one stays behind, and the rest go on", () => {
  const simulation = simulate(SCENARIOS.stack);
  assert.deepEqual(returns(simulation), [[1, [], "one breaks the build"]]);
  assert.deepEqual(landed(simulation), [[3]]);
  assert.deepEqual(simulation.waiting, [{ number: 1, why: "returned to its worker" }, { number: 2, why: "waits for #1" }]);
});

test("a bad stacked change is tested with what it is stacked on, and returns alone", () => {
  const simulation = simulate({ ...SCENARIOS.stack, failing: [{ commits: ["h2"], test: "two" }] });
  assert.deepEqual(groupsRun(simulation).slice(0, 4), [[1, 2, 3], [1], [1, 2], [1, 3]]);
  assert.deepEqual(returns(simulation), [[2, [], "two"]]);
  assert.deepEqual(landed(simulation), [[1, 3]]);
});

test("a stacked change never goes ahead of the one below it, even when it was approved first", () => {
  const simulation = simulate({ required: MATRIX, bases: { main: "m0" }, pulls: [change(2, { after: [1] }), change(1)] });
  assert.deepEqual(landed(simulation), [[1], [2]]);
});

test("a change that shares a file, or lands on another branch, ends the group, and none jumps ahead of it", () => {
  const shared = simulate({ required: MATRIX, bases: { main: "m0" }, pulls: [change(1), change(2, { files: ["src/1.ts"] }), change(3)] });
  assert.deepEqual(landed(shared), [[1], [2, 3]]);
  const branches = simulate({ required: MATRIX, bases: { main: "m0", next: "n0" }, pulls: [change(1), change(2, { target: "next" }), change(3)] });
  assert.deepEqual(branches.landed.map(({ target, base }) => [target, base.length]), [["main", 2], ["next", 2], ["main", 12]]);
});

test("the same scenario gives the same log", () => {
  assert.deepEqual(simulate(SCENARIOS.interaction).log, simulate(SCENARIOS.interaction).log);
});

test("a base from outside that fails by itself blames no change", () => {
  const red = simulate(SCENARIOS["red-base"]);
  assert.deepEqual([returns(red), landed(red)], [[], []]);
  assert.deepEqual(groupsRun(red), [[1, 2, 3], [1, 2, 3], [1], []]);
  assert.deepEqual(red.waiting.map(({ why }) => why), Array.from({ length: 3 }, () => "the base of main fails its checks"));
});

test("a broken base holds its branch back only while the branch is at it", () => {
  const { log } = simulate(SCENARIOS["red-base"]);
  const world = new SimulatedHost(SCENARIOS["red-base"]);
  const groupAt = (commit: string): number[] => nextGroup({ world: Object.assign(world, { bases: { main: commit } }), log, required: MATRIX });
  assert.deepEqual([groupAt("m1"), groupAt("m2")], [[], [1, 2, 3]]);
});

test("a sound base from outside is cleared by one run, and the bad change is still returned", () => {
  const simulation = simulate({ ...SCENARIOS["base-update"], failing: [{ commits: ["h2"], test: "two" }] });
  assert.deepEqual(groupsRun(simulation), [[1, 2, 3], [1, 2, 3], [1], [2], [], [1, 3]]);
  assert.deepEqual([returns(simulation), landed(simulation)], [[[2, [], "two"]], [[1, 3]]]);
});

test("a runner that fails twice on the base check stops the change being judged, and asks no more", () => {
  const simulation = simulate({ ...SCENARIOS["base-update"], pulls: [change(1)], failing: [{ commits: ["h1"], test: "one" }], unstarted: [{ commits: ["m1"], times: 9, cause: "lost" }] });
  assert.deepEqual([returns(simulation), landed(simulation)], [[], []]);
});

test("a new head releases a returned change, and a stopped one", () => {
  const fixed = simulate({ ...SCENARIOS["bad-middle"], happenings: [{ at: 100, kind: "push", number: 2, head: "h2b" }, { at: 101, kind: "approve", number: 2 }] });
  assert.deepEqual([landed(fixed), fixed.waiting], [[[1, 3], [2]], []]);
  const released = simulate({ ...SCENARIOS["broken-runner"], happenings: [1, 2, 3].flatMap((number) => [{ at: 100, kind: "push", number, head: `n${number}` }, { at: 101, kind: "approve", number }] as const) });
  assert.deepEqual([landed(released).flat().toSorted((one, two) => one - two), released.waiting], [[1, 2, 3], []]);
});

test("two branches at one base with one head each get their own run and landing", () => {
  const simulation = simulate({ required: MATRIX, bases: { main: "m0", next: "m0" }, pulls: [change(1, { head: "x" }), change(2, { head: "x", target: "next" })] });
  assert.deepEqual([landed(simulation), groupsRun(simulation)], [[[1], [2]], [[1], [2]]]);
});

test("a pair that needs a third change under one of them names every other", () => {
  const simulation = simulate({ ...SCENARIOS["bad-middle"], pulls: [change(1), change(2), change(3, { after: [2] })], failing: [{ commits: ["h1", "h2", "h3"], test: "all" }] });
  assert.deepEqual(returns(simulation), [[3, [1, 2], "all"]]);
});

test("a run that ends at the minute the base moves has ended first", () => {
  const simulation = simulate({ ...SCENARIOS["base-update"], happenings: [{ at: 12, kind: "base", target: "main", commit: "m1" }] });
  assert.deepEqual(simulation.landed.map(({ base }) => base), ["m0"]);
});

test("a happening that names a pull request the scenario has not is refused by name", () => {
  assert.throws(() => simulate({ ...SCENARIOS.restart, happenings: [{ at: 5, kind: "approve", number: 9 }] }), /no pull request #9/);
});

test("a base update keeps what the branch held, so a fault of the old base is still there", () => {
  const simulation = simulate({ ...SCENARIOS["base-update"], failing: [{ commits: ["m0"], test: "old base" }] });
  assert.deepEqual([returns(simulation), landed(simulation)], [[], []]);
});

test("a move that reverts the old base's fault leaves it behind, and the changes land", () => {
  const happenings = [{ at: 5, kind: "base", target: "main", commit: "m1", reverts: ["m0"] }] as const;
  const simulation = simulate({ ...SCENARIOS["base-update"], happenings, failing: [{ commits: ["m0"], test: "old base" }] });
  assert.deepEqual([returns(simulation), landed(simulation), simulation.waiting], [[], [[1, 2, 3]], []]);
});

test("a broken base that is reverted lets the queue go on", () => {
  const repair = { at: 60, kind: "base", target: "main", commit: "m2", reverts: ["m1"] } as const;
  const simulation = simulate({ ...SCENARIOS["red-base"], happenings: [{ at: 5, kind: "base", target: "main", commit: "m1" }, repair] });
  assert.deepEqual([returns(simulation), landed(simulation), simulation.waiting], [[], [[1, 2, 3]], []]);
});
