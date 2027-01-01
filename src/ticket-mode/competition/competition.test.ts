import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { runCompetition } from "./competition.ts";
import type { Result } from "./competition.types.ts";
import { built, LIMITS, picks, play, stageOf, World } from "./fakes.ts";
import type { Scenario } from "./fakes.types.ts";
import { readRecord, spentUsd } from "./record.ts";
import { SCENARIOS } from "./scenarios.ts";

const GOOD = [built("a", 40), built("b", 60)] as const;
const folder = () => temporaryDirectory("competition-");
const preferred = SCENARIOS.find(({ name }) => name === "preferred") as Scenario;
const played = (scenario: Omit<Scenario, "name" | "shows">) => play({ name: "case", shows: "case", ...scenario }, folder());
const outcome = (result: Result) => (result.kind === "winner" ? `winner ${result.candidate}` : result.kind);
const split = (_round: number, reviewer: number) => picks(reviewer === 1 ? "a" : "b");
const recordFile = () => join(folder(), "record.json");

/** How a `scenario` ended, once it is seen to have kept its result within its cap. */
async function ending(scenario: Scenario): Promise<[string, string, number]> {
  const { result, cost, programs, record } = await play(scenario, folder());
  assert.ok(cost.usd <= (scenario.limits?.maxUsd ?? LIMITS.maxUsd) + 1e-9, `${scenario.name} spent $${cost.usd}`);
  assert.deepEqual(record.result, result, scenario.name);
  return [outcome(result), result.reason, programs.length];
}

/** A competition of six programs, lost at the `lost`th of them and started again. */
async function assertSurvivesLossAt(lost: number): Promise<void> {
  const { result, programs, record, cost } = await played({ builds: GOOD, reviews: split, lostAt: [lost] });
  assert.deepEqual([outcome(result), programs.length, new Set(programs).size], ["person", 7, 6], `lost at ${lost}`);
  const unended = record.programs.filter(({ end }) => end === null);
  assert.deepEqual(unended.map(({ key }) => key), [programs[lost - 1]]);
  assert.ok(cost.usd <= LIMITS.maxUsd + 1e-9 && cost.usd >= unended[0].shareUsd, `lost at ${lost}: $${cost.usd}`);
}

/** Removal and the switch, each at the start of the `at`th program, after which `started` programs ran in all. */
async function assertStopsAt(at: number, started: number): Promise<void> {
  const removed = await played({ builds: GOOD, removedAt: at });
  const off = await played({ builds: GOOD, offAt: at });
  assert.deepEqual([outcome(removed.result), outcome(off.result)], ["cancelled", "ordinary"], `at ${at}`);
  assert.deepEqual([removed.programs.length, off.programs.length], [started, started]);
}

/** A record holding `text`, which no competition can read. */
async function assertRefused(text: string): Promise<void> {
  const path = recordFile();
  writeFileSync(path, text);
  const world = new World();
  const result = await runCompetition(stageOf(preferred, world, path));
  assert.equal(result.kind, "ordinary");
  assert.match(result.reason, /record\.json is not/);
  assert.deepEqual([world.programs, readFileSync(path, "utf8")], [[], text]);
}

test("HEY-641: each case of the table ends as it says, within maxUsd and handing on at most one candidate", async () => {
  const ended = Object.fromEntries(await Promise.all(SCENARIOS.map(async (scenario) => [scenario.name, await ending(scenario)])));
  assert.deepEqual(ended, {
    winner: ["winner b", "the only candidate that qualifies", 2],
    preferred: ["winner b", "every reviewer with a preference prefers it", 4],
    equal: ["winner a", "the reviewers call the candidates equal, and its change is smaller", 4],
    "equal-size": ["person", "the reviewers call the candidates equal, and their changes are the same size (a: a.patch, b: b.patch)", 4],
    disagreement: ["winner b", "most reviewers prefer it after the last round", 8],
    "even-split": ["person", "the reviewers are evenly split after the last round (a: a.patch, b: b.patch)", 6],
    "proven-finding": ["winner b", "the other candidate has a proven blocking finding", 4],
    "both-failing": ["person", "no candidate qualifies (a: a.patch, b: b.patch)", 2],
    "one-provider-lost": ["winner b", "the only candidate that qualifies", 2],
    "both-providers-lost": ["ordinary", "both builders were lost to their provider", 2],
    "no-reviewer": ["person", "no reviewer can be asked (a: a.patch, b: b.patch)", 4],
    "money-spent": ["ordinary", "maxUsd is spent", 2],
    "time-spent": ["ordinary", "maxMinutes is spent", 2],
    "broken-start": ["ordinary", "the starting tree fails its own check", 0],
    restart: ["winner a", "every reviewer with a preference prefers it", 5],
    "lost-twice": ["ordinary", "the competition was lost twice", 5],
    cancelled: ["cancelled", "the ticket was removed", 1],
    "turned-off": ["ordinary", "the competitive strategy is off", 1],
  });
});

test("HEY-641: a build that did not finish or changed nothing is out, and a winner carries its patch", async () => {
  const alone = { kind: "winner", candidate: "b", patch: "b.patch", reason: "the only candidate that qualifies" };
  const unfinished = await played({ builds: [{ kind: "unfinished" }, built("b", 60)] });
  const unchanged = await played({ builds: [built("a", 0), built("b", 60)] });
  assert.deepEqual([unfinished.result, unchanged.result, unfinished.programs.length, unchanged.programs.length], [alone, alone, 2, 2]);
  const neither = await played({ builds: [{ kind: "unfinished" }, { kind: "lost" }] });
  assert.deepEqual(neither.result, { kind: "person", reason: "no candidate qualifies" });
});

test("HEY-641: a tie beside a preference is no disagreement, a reviewer that cannot be asked counts for nobody, and two proven findings leave a person", async () => {
  const tied = await played({ builds: GOOD, reviews: (_, reviewer) => picks(reviewer === 1 ? "tie" : "b") });
  const alone = await played({ builds: GOOD, reviews: (_, reviewer) => picks(reviewer === 1 ? null : "b") });
  assert.deepEqual([outcome(tied.result), tied.programs.length, outcome(alone.result), alone.programs.length], ["winner b", 4, "winner b", 4]);
  const both = await played({ builds: GOOD, reviews: (_, reviewer) => picks("a", reviewer === 1 ? "a" : "b") });
  assert.match(both.result.reason, /^each candidate has a proven blocking finding/);
});

test("HEY-641: a finding proven in an earlier round still blocks in a later one", async () => {
  const { result } = await played({
    builds: [built("a", 40), built("b", 60)],
    limits: { maxReviewRounds: 3 },
    reviews: (round, reviewer) => (round === 2 ? picks(null, "a") : picks(reviewer === 1 ? "a" : "b")),
  });
  assert.deepEqual([outcome(result), result.reason], ["winner b", "the other candidate has a proven blocking finding"]);
});

test("HEY-641: each builder gets three eighths of maxUsd and each review an even part of the quarter left for them", async () => {
  const { record } = await played({ builds: GOOD, reviews: (_, reviewer) => picks(reviewer === 1 ? "a" : "b") });
  assert.deepEqual(record.programs.map(({ key, shareUsd }) => [key, shareUsd]), [
    ["build-a", 1.5], ["build-b", 1.5], ["review-1-1", 0.25], ["review-1-2", 0.25], ["review-2-1", 0.4], ["review-2-2", 0.4],
  ]);
});

test("HEY-641: a builder that passes its cap leaves the reviewers only what is left of maxUsd, and nothing below a cent starts", async () => {
  const over = await played({ builds: GOOD, buildUsd: 1.9 });
  assert.equal(over.record.programs[2].shareUsd.toFixed(3), "0.050");
  const none = await played({ builds: GOOD, limits: { maxUsd: 0.01 } });
  assert.deepEqual([outcome(none.result), none.result.reason, none.programs.length], ["ordinary", "maxUsd is spent", 0]);
  const cent = await played({ builds: GOOD, limits: { maxUsd: 0.16 } });
  assert.deepEqual([cent.record.programs[2].shareUsd, cent.programs.length], [0.01, 4]);
});

test("HEY-641: with a limit spent a sole qualifying candidate wins", async () => {
  const building = await played({ builds: GOOD, buildMinutes: 130, lostAt: [2] });
  assert.deepEqual([outcome(building.result), building.result.reason], ["winner a", "the only candidate that qualified when maxMinutes is spent"]);
  const reviewing = await played({ builds: GOOD, reviews: () => picks("a", "a"), lostAt: [4], limits: { maxMinutes: 21 } });
  assert.deepEqual([outcome(reviewing.result), reviewing.result.reason], ["winner b", "the only candidate that qualified when maxMinutes is spent"]);
});

test("HEY-641: a stage lost at any program ends the same on its next start, asks no answered program again and keeps the lost share counted", async () => {
  await Promise.all([1, 2, 3, 4, 5, 6].map((lost) => assertSurvivesLossAt(lost)));
});

test("HEY-641: a builder run again gets a share of what the builders' part has left", async () => {
  const { record } = await played({ builds: GOOD, lostAt: [1] });
  assert.deepEqual(record.programs.slice(0, 3).map(({ key, shareUsd }) => [key, shareUsd]), [["build-a", 1.5], ["build-b", 1.5], ["build-a", 0.5]]);
});

test("HEY-641: removing the ticket or turning the strategy off at any program starts nothing more and hands nothing on", async () => {
  await Promise.all([assertStopsAt(1, 1), assertStopsAt(3, 3), assertStopsAt(4, 4)]);
});

test("HEY-641: a result once reached is answered again with nothing started, and removal or the switch still overrides a winner", async () => {
  const world = new World();
  const stage = stageOf(preferred, world, recordFile());
  const first = await runCompetition(stage);
  assert.deepEqual(await runCompetition(stage), first);
  assert.equal(world.programs.length, 4);
  world.turnOff();
  const off = await runCompetition(stage);
  world.removal.abort();
  const removed = await runCompetition(stage);
  assert.deepEqual([off.kind, removed.kind], ["ordinary", "cancelled"]);
  assert.equal(world.programs.length, 4);
});

test("HEY-641: the record holds a program's share before it runs", async () => {
  const path = recordFile();
  const held: number[] = [];
  const stage = stageOf(preferred, new World(), path);
  await runCompetition({ ...stage, build: (ask) => { held.push(spentUsd(readRecord(path, 0), "build")); return stage.build(ask); } });
  assert.equal(held[0], 3);
});

test("HEY-641: a record that cannot be read starts nothing and is left as it was", async () => {
  await Promise.all(["{", "null", "{\"version\":2}", "{\"version\":1,\"starts\":0,\"programs\":[]}"].map((text) => assertRefused(text)));
});

test("HEY-641: a program that fails outright fails the stage once the others are recorded", async () => {
  const directory = folder();
  mkdirSync(join(directory, "competition"));
  const path = join(directory, "competition", "record.json");
  const stage = stageOf(preferred, new World(), path);
  const broken = { ...stage, build: (ask: Parameters<typeof stage.build>[0]) => (ask.candidate === "a" ? Promise.reject(new Error("broken")) : stage.build(ask)) };
  await assert.rejects(runCompetition(broken), /broken/);
  assert.deepEqual(readRecord(path, 0).programs.map(({ key, end }) => [key, end !== null]), [["build-a", false], ["build-b", true]]);
});

test("HEY-641: the minute that reaches maxMinutes starts nothing more, and a record that is not JSON keeps its cause", async () => {
  const { result, programs } = await played({ builds: GOOD, limits: { maxMinutes: 20 } });
  assert.deepEqual([result.reason, programs.length], ["maxMinutes is spent", 2]);
  const path = recordFile();
  writeFileSync(path, "{");
  assert.throws(() => readRecord(path, 0), (error: Error) => error.cause instanceof SyntaxError);
});

test("HEY-641: a made-up reviewer spends no more than its share, and play passes on a failure that is no lost stage", async () => {
  const small = await played({ builds: GOOD, limits: { maxUsd: 0.4 } });
  assert.equal(small.cost.usd.toFixed(3), "0.350");
  await assert.rejects(played({ builds: GOOD, reviews: () => { throw new Error("broken reviewer"); } }), /broken reviewer/);
});

test("HEY-641: a stage lost while both builders run has no money left for them, and the ordinary run starts", async () => {
  const { result, programs, cost } = await played({ builds: GOOD, lostAt: [1, 2] });
  assert.deepEqual([outcome(result), result.reason, programs.length, cost.usd], ["ordinary", "maxUsd is spent", 2, 3]);
});

test("HEY-641: the ticket removed while the starting tree is checked ends as removed, whatever the check said", async () => {
  const world = new World();
  const stage = stageOf(preferred, world, recordFile());
  const result = await runCompetition({ ...stage, checkStart: () => { world.removal.abort(); return Promise.resolve(false); } });
  assert.equal(result.kind, "cancelled");
});

test("HEY-641: turning the strategy off after a winner keeps the winner in the record", async () => {
  const world = new World();
  const stage = stageOf(preferred, world, recordFile());
  const first = await runCompetition(stage);
  world.turnOff();
  const off = await runCompetition(stage);
  assert.equal(off.kind, "ordinary");
  assert.deepEqual(readRecord(stage.recordPath, 0).result, first);
});

test("HEY-641: a program that fails because the ticket was removed ends the competition as removed", async () => {
  const world = new World();
  const stage = stageOf(preferred, world, recordFile());
  const result = await runCompetition({ ...stage, build: () => { world.removal.abort(); return Promise.reject(new Error("aborted")); } });
  assert.equal(result.kind, "cancelled");
});

test("HEY-641: a cost that is no number counts at the program's whole share", async () => {
  const stage = stageOf(preferred, new World(), recordFile());
  await runCompetition({ ...stage, build: async (ask) => ({ ...(await stage.build(ask)), usd: NaN }) });
  assert.equal(spentUsd(readRecord(stage.recordPath, 0), "build"), 3);
});
