/**
 * No untested commit lands (HEY-643): thousands of seeded orders of pushes, approvals, base updates, restarts and failures, each landing checked against what was really tested.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { candidateId } from "./candidate.ts";
import type { Judged, Live, Random, Searched, Seeded } from "./landing.test.types.ts";
import { landingRefusal } from "./landing.ts";
import { change, MATRIX, SCENARIOS } from "./scenarios.ts";
import { simulate } from "./simulator.ts";
import type { Entry, Facts, Happening, LandingRule, Scenario, Simulation } from "./simulator.types.ts";
import { SimulatedHost } from "./world.ts";

const SEEDS = 3000;
const PULLS = 5;

/** Every violation over the seeded trials, and how many landings they made, under `rule`. */
function searched(rule: LandingRule): Searched {
  const seeds = Array.from({ length: SEEDS }, (_, index) => searchedSeed(index + 1, rule));
  return { found: seeds.flatMap(({ found }) => found), landings: seeds.reduce((sum, { landings }) => sum + landings, 0) };
}

/** The violations and landings of the trial of `seed` under `rule`. */
function searchedSeed(seed: number, rule: LandingRule): Searched {
  const { scenario, trial } = trialOf(seed);
  const simulation = simulate(scenario, { ...trial, rule });
  return { found: violations(scenario, simulation).map((violation) => `seed ${seed}: ${violation}`), landings: simulation.landed.length };
}

/** The trial of `seed`: five changes, some sharing files or stacked, with faults, happenings and restarts. */
function trialOf(seed: number): Seeded {
  const random = randomFrom(seed);
  const numbers = Array.from({ length: PULLS }, (_, index) => index + 1);
  const pulls = numbers.map((number) => change(number, { files: [`f${random(8)}`], after: number > 1 && random(4) === 0 ? [number - 1] : [] }));
  const scenario: Scenario = {
    required: MATRIX, bases: { main: "m0" }, pulls,
    happenings: Array.from({ length: random(7) }, (_, index) => happeningOf(random, index)),
    failing: Array.from({ length: random(3) }, () => ({ commits: [`h${1 + random(PULLS)}`, `h${1 + random(PULLS)}`], test: "breaks", platform: MATRIX[random(2)].platform })),
    unstarted: random(3) === 0 ? [{ commits: [`h${1 + random(PULLS)}`], times: 1 + random(2), cause: "lost" }] : [],
  };
  return { scenario, trial: { restartAfter: [1 + random(40), 1 + random(40)] } };
}

/** The happening number `index`, drawn from `random`. It has a fraction of a minute of its own, so that none happens at the very minute a run ends. */
function happeningOf(random: Random, index: number): Happening {
  const at = 1 + random(80) + (index + 1) / 16;
  const number = 1 + random(PULLS);
  const kinds: Happening[] = [
    { at, kind: "push", number, head: `h${number}-${index}` }, { at, kind: "approve", number },
    { at, kind: "base", target: "main", commit: `m${index}` }, { at, kind: "restart" },
  ];
  return kinds[random(kinds.length)];
}

/** A repeatable stream of numbers from `seed` (a linear congruential generator). */
function randomFrom(seed: number): Random {
  let state = seed;
  return (below) => {
    state = (state * 48_271) % 2_147_483_647;
    return state % below;
  };
}

/** What is wrong with each landing of `simulation` of `scenario`: a commit nobody tested, a base, head or approval that was not live, or a change landed twice. */
function violations(scenario: Scenario, simulation: Simulation): string[] {
  const passed = passedEverywhere(simulation.log);
  const numbers = simulation.landed.flatMap(({ members }) => members.map(({ number }) => number));
  const twice = numbers.filter((number, index) => numbers.indexOf(number) !== index).map((number) => `#${number} landed twice`);
  return [...twice, ...simulation.landed.flatMap(({ id, base, members, at }, index) => {
    const live = liveAt(scenario, simulation.landed.slice(0, index), at);
    const isTested = id === candidateId(base, members.map(({ head }) => head)) && passed.has(id);
    const stale = members.filter(({ number, head }) => live.head(number) !== head).map(({ number }) => `${id} holds #${number} at a head that is not approved`);
    return [...(isTested ? [] : [`${id} was not tested`]), ...(base === live.base ? [] : [`${id} was built on an old base`]), ...stale];
  })];
}

/** The identities whose run, by `log`, found a pass on every platform of the matrix. Read from the results alone, never from the rule under test. */
function passedEverywhere(log: readonly Entry[]): Set<string> {
  const passes = log.flatMap((entry) => (entry.kind === "result" && entry.outcome.kind === "pass" ? [[entry.id, entry.platform]] : []));
  const byId = [...Map.groupBy(passes, ([id]) => id)];
  return new Set(byId.filter(([, own]) => new Set(own.map(([, platform]) => platform)).size === MATRIX.length).map(([id]) => id));
}

/** The base and each head and approval the code host of `scenario` had at the minute `at`, worked out from what happened and what landed `earlier`. */
function liveAt(scenario: Scenario, earlier: Simulation["landed"], at: number): Live {
  const before = (scenario.happenings ?? []).filter((happening) => happening.at < at).toSorted((one, two) => one.at - two.at);
  const moved = before.findLast((happening) => happening.kind === "base");
  const previous = earlier.at(-1);
  const landedBase = previous?.id ?? "m0";
  const head = (number: number): string | null => {
    const last = before.findLast((happening) => (happening.kind === "push" || happening.kind === "approve") && happening.number === number);
    if (last?.kind === "push") return null;
    const pushed = before.findLast((happening) => happening.kind === "push" && happening.number === number);
    return pushed?.kind === "push" ? pushed.head : `h${number}`;
  };
  return { base: moved !== undefined && moved.at > (previous?.at ?? -1) ? moved.commit : landedBase, head };
}

test("no order of events lands a commit that did not pass as itself", () => {
  const { found, landings } = searched(landingRefusal);
  assert.deepEqual(found, []);
  assert.ok(landings > SEEDS, `the trials land changes (${landings})`);
});

/** A weakened rule: it takes any recorded run of `id`, whatever the `facts` say has happened to the base and the heads. */
const staleAllowed: LandingRule = (id, facts) => {
  const reason = landingRefusal(id, facts);
  return reason === "the base or a head has changed" ? null : reason;
};

test("the search finds a rule that lets a stale pass land", () => {
  assert.notDeepEqual(searched(staleAllowed).found, []);
});

test("the search finds a rule that lands what no check passed", () => {
  assert.notDeepEqual(searched(() => null).found, []);
});

const ID = candidateId("m0", ["h1", "h2"]);
const run: Entry = { at: 0, kind: "run", candidate: { id: ID, target: "main", base: "m0", members: [{ number: 1, head: "h1" }, { number: 2, head: "h2" }] }, cells: MATRIX };
const passOn = (platform: string): Entry => ({ at: 12, kind: "result", id: ID, run: 0, check: "gate", platform, outcome: { kind: "pass" } });
const tested: Entry[] = [run, passOn("ubuntu-latest"), passOn("macos-latest")];

/** What the rule says of the recorded pair, with `log` and the scenario as `over` changes it. */
function judged({ log = tested, ...over }: Judged = {}): string | null {
  const world = new SimulatedHost({ ...SCENARIOS["bad-middle"], ...over });
  const facts: Facts = { world, log, required: MATRIX };
  return landingRefusal(ID, facts);
}

test("the rule lets the exact candidate land, and names why it refuses any other", () => {
  assert.equal(judged(), null);
  assert.equal(judged({ log: [] }), "no run of it is recorded");
  assert.equal(judged({ bases: { main: "m1" } }), "the base or a head has changed");
  assert.equal(judged({ pulls: [change(1), change(2, { head: "h2b" })] }), "the base or a head has changed");
  assert.equal(judged({ pulls: [change(1), change(2, { approvedHead: "h0" })] }), "an approval is not for the head");
  assert.equal(judged({ log: tested.slice(0, 2) }), "not every required check passed on every platform");
  assert.equal(judged({ pulls: [change(1), change(2, { after: [3] }), change(3)] }), "a change it depends on is not under it");
  assert.equal(judged({ pulls: [change(1, { after: [2] }), change(2)] }), "a change it depends on is not under it");
});

test("a pass of one check is none of another on the same platform", () => {
  const world = new SimulatedHost(SCENARIOS["bad-middle"]);
  const required = [...MATRIX, { check: "lint", platform: "ubuntu-latest", minutes: 1, command: "pnpm run lint" }];
  assert.equal(landingRefusal(ID, { world, log: tested, required }), "not every required check passed on every platform");
});
