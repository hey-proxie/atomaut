/**
 * The tests use a fake `fetch`, a fake key, a fixture row and a temp directory only: they reach no network, no real key and no corpus.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- nothing here calls `gh`; every dependency is injected
import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_STATE_BYTES } from "../decisions/decision-provider.ts";
import { composeRoute, HAIKU_MAX_P_DEBUGGING, HAIKU_MAX_P_SUBSYSTEMS, HAIKU_MIN_P_MECHANICAL, HAIKU_MIN_P_SCORE, HAIKU_MIN_P_SMALL, MEDIUM_MAX_P_SUBSYSTEMS, MEDIUM_MIN_P_SCORE, scoreAtMost, type Readings, fallbackRoute, routeState } from "./engineer-route-program.ts";
import { SCORE_LEVELS, SECRET_BODY_TEXT, bodyOf, rowOf } from "../engineer-route/engineer-route-fixture.ts";

/** A distribution over the five levels with `level` holding `p` and the rest spread evenly: a score of that level, as sure as `p`. */
const atLevel = (level: number): Record<string, number> =>
  Object.fromEntries(SCORE_LEVELS.map((at) => [String(at), at === level ? 0.9 : (1 - 0.9) / (SCORE_LEVELS.length - 1)]));
/**
 * P(level) for the levels given; the rest of the distribution is the remainder spread over the levels not named, so the total is 1.
 * @param given the probability of each level named, keyed by level
 */
const levelsOf = (given: Record<number, number>): Record<string, number> => {
  const unnamed = SCORE_LEVELS.filter((at) => !Object.hasOwn(given, at));
  const rest = (1 - Object.values(given).reduce((a, b) => a + b, 0)) / unnamed.length;
  return Object.fromEntries(SCORE_LEVELS.map((at) => [String(at), Object.hasOwn(given, at) ? given[at] : rest]));
};
const CLEAN: Readings = { mechanical: 0.95, subsystems: 0.05, debugging: 0.05, score: atLevel(2) };
const SMALL = { regionFiles: 2 };
const MANY = { regionFiles: 4 };
const at = (over: Partial<Readings>) => composeRoute({ ...CLEAN, mechanical: 0.05, ...over }, SMALL);

test("composeRoute: mechanical and a score probably at most 3 is Haiku/high (a11ign#4877); the readings one step away are not, and each lands where its own rule says", () => {
  assert.equal(composeRoute(CLEAN, SMALL), "haiku/high");
  assert.equal(composeRoute({ ...CLEAN, score: atLevel(1) }, SMALL), "haiku/high");
  assert.equal(composeRoute({ ...CLEAN, score: atLevel(3) }, SMALL), "haiku/high", "score 3 IS a Haiku row now (HAIKU_MAX_SCORE, #4877); it routed sonnet/medium at 2");
  assert.equal(composeRoute({ ...CLEAN, score: atLevel(4) }, SMALL), "sonnet/high", "one level above the limit stays off Haiku, mechanical or not");
  assert.equal(composeRoute({ ...CLEAN, mechanical: 0.05 }, SMALL), "haiku/high", "a non-mechanical score 2 IS Haiku's on size (#4902): mechanical is a logged signal, not a gate");
  assert.equal(composeRoute({ ...CLEAN, mechanical: null }, SMALL), "haiku/high", "mechanical not given changes nothing for a scored row");
  assert.equal(composeRoute({ ...CLEAN, mechanical: 0.05, score: atLevel(4) }, SMALL), "sonnet/high", "the control: size is the gate, so a non-mechanical score 4 is not lowered");
  assert.equal(composeRoute({ ...CLEAN, debugging: 0.95 }, SMALL), "sonnet/high", "debugging an unknown failure holds every rung");
});

test("composeRoute DONE-WHEN 1 (#4902): each threshold is a boundary, held to its own side, and none is the old confidence floor (a yes/no at 0.65 has a confidence of 0.3)", () => {
  assert.deepEqual([HAIKU_MIN_P_SMALL, HAIKU_MIN_P_SCORE, HAIKU_MAX_P_SUBSYSTEMS, HAIKU_MAX_P_DEBUGGING, MEDIUM_MIN_P_SCORE, MEDIUM_MAX_P_SUBSYSTEMS], [0.6, 0.9, 0.1, 0.25, 0.6, 0.5], "the chairman's values (#4902)");
  assert.equal(HAIKU_MIN_P_MECHANICAL, 0.65, "the one place mechanical still decides: an unscored row in a small Region");
  const contained = levelsOf({ 1: 0.025, 2: 0.025, 3: 0.85 });
  assert.equal(at({ score: levelsOf({ 1: 0.3, 2: 0.3 }) }), "haiku/high", "P(score <= 2) of exactly 0.6, summed over TWO levels, qualifies on size");
  assert.equal(at({ score: levelsOf({ 1: 0.3, 2: 0.29 }) }), "sonnet/medium", "0.59 does not, and falls to the medium rule");
  assert.equal(at({ score: contained, subsystems: 0.1, debugging: 0.25 }), "haiku/high", "P(score <= 3) 0.9, subsystems 0.1 and debugging 0.25 are each AT their bound, and qualify");
  assert.equal(at({ score: levelsOf({ 1: 0.025, 2: 0.025, 3: 0.84 }), subsystems: 0.05, debugging: 0.05 }), "sonnet/medium", "P(score <= 3) of 0.89 is under 0.9");
  assert.equal(at({ score: contained, subsystems: 0.11, debugging: 0.05 }), "sonnet/medium", "subsystems just over 0.1");
  assert.equal(at({ score: contained, subsystems: 0.05, debugging: 0.26 }), "sonnet/medium", "debugging just over 0.25");
  assert.equal(at({ score: contained, subsystems: null, debugging: 0.05 }), "sonnet/medium", "subsystems not given is not containment");
  assert.equal(at({ score: contained, subsystems: 0.05, debugging: null }), "sonnet/medium", "debugging not given is not containment");
  assert.equal(at({ score: levelsOf({ 1: 0.2, 2: 0.2, 3: 0.2 }) }), "sonnet/medium", "P(score <= 3) of 0.6 is the medium rule's");
  assert.equal(at({ score: levelsOf({ 1: 0.2, 2: 0.2, 3: 0.19 }) }), "sonnet/high", "0.59 does not qualify for medium");
  assert.equal(at({ score: contained, subsystems: 0.49, debugging: 0.05 }), "sonnet/medium", "P(subsystems) under 0.5 passes the medium rule");
  assert.equal(at({ score: contained, subsystems: 0.5, debugging: 0.05 }), "sonnet/high", "and AT 0.5 does not: the bound is strict");
  assert.equal(at({ debugging: 0.49 }), "haiku/high", "a size-qualified row is held only by the debugging hold");
  assert.equal(at({ debugging: 0.5 }), "sonnet/high", "P(debugging) at 0.5 holds the row at the top");
});

test("composeRoute DONE-WHEN 1: a score split across ADJACENT levels is read as the sum, so 0.3 at level 2, 0.3 at level 3 and 0.35 at level 4 is not Haiku's but is a Sonnet/medium row though no level is likely", () => {
  const split = levelsOf({ 2: 0.3, 3: 0.3, 4: 0.35 });
  assert.deepEqual([scoreAtMost(split, 2), scoreAtMost(split, 3)], [0.325, 0.625], "P(<=2) is level 1's 0.025 of the remainder plus level 2's 0.3; P(<=3) adds level 3's 0.3");
  assert.equal(composeRoute({ ...CLEAN, score: split }, SMALL), "sonnet/medium", "P(score <= 3) is over 0.6 and under Haiku's 0.9, mechanical or not");
  assert.equal(composeRoute({ ...CLEAN, score: levelsOf({ 2: 0.3, 3: 0.25, 4: 0.4 }) }, SMALL), "sonnet/high", "the control: the same shape with 0.4 above level 3 is P(score <= 3) of 0.575");
});

test("composeRoute: mechanical with the score NOT GIVEN is Haiku/high only when the Region names at most 3 files; a non-mechanical row with no score never lowers", () => {
  const unscored = { ...CLEAN, score: null };
  assert.equal(composeRoute(unscored, { regionFiles: 3 }), "haiku/high");
  assert.equal(composeRoute(unscored, { regionFiles: 1 }), "haiku/high");
  assert.equal(composeRoute(unscored, MANY), "sonnet/high", "a fourth file (or a directory, which counts as four) is not a small Region");
  assert.equal(composeRoute(unscored, { regionFiles: 0 }), "sonnet/high", "a Region that names nothing is not small, it is unread");
  for (const readings of [{ ...unscored, mechanical: 0.05 }, { ...unscored, mechanical: null }]) {
    assert.equal(composeRoute(readings, SMALL), "sonnet/high", JSON.stringify(readings));
  }
});

test("composeRoute: a score probably at most 3 with subsystems NOT probably yes is Sonnet/medium; a probable yes, a higher score and no score are Sonnet/high", () => {
  const medium: Readings = { mechanical: 0.05, subsystems: 0.3, debugging: 0.05, score: atLevel(3) };
  assert.equal(composeRoute(medium, SMALL), "sonnet/medium");
  assert.equal(composeRoute({ ...medium, subsystems: null }, SMALL), "sonnet/medium", "subsystems not given passes");
  assert.equal(composeRoute({ ...medium, debugging: null }, SMALL), "sonnet/medium", "only a probable debugging YES holds a row");
  assert.equal(composeRoute({ ...medium, score: atLevel(1) }, MANY), "haiku/high", "a scored row is Haiku's on size, whatever the Region names (the Region only gates an unscored one)");
  for (const flipped of [{ subsystems: 0.9 }, { debugging: 0.9 }, { score: atLevel(4) }, { score: atLevel(5) }, { score: null }]) {
    assert.equal(composeRoute({ ...medium, ...flipped }, SMALL), "sonnet/high", JSON.stringify(flipped));
  }
});

test("routeState: title, Region entries, Acceptance text and Done-when items -- never the body -- and under the byte limit", () => {
  const row = rowOf({ body: bodyOf({ extra: `${SECRET_BODY_TEXT}\n\n`, region: ["atomaut:src/a.ts", "- `src/b.ts`"], doneWhen: ["1. First.", "- Second."] }) });
  const state = routeState(row);
  assert.deepEqual(Object.keys(state).toSorted((a, b) => a.localeCompare(b)), ["acceptance", "doneWhen", "region", "title"]);
  assert.deepEqual(state.region, ["atomaut:src/a.ts", "src/b.ts"]);
  assert.deepEqual(state.doneWhen, ["First.", "Second."]);
  assert.equal(state.acceptance, "pnpm test");
  assert.ok(!JSON.stringify(state).includes(SECRET_BODY_TEXT));
  const region = Array.from({ length: 50 }, (_unused, i) => `src/${"x".repeat(400)}${i}.ts`);
  const acceptance = "pnpm test ".repeat(500);
  const doneWhen = Array.from({ length: 40 }, () => "d".repeat(900));
  const huge = routeState(rowOf({ title: "t".repeat(5000), body: bodyOf({ region, acceptance, doneWhen }) }));
  assert.ok(Buffer.byteLength(JSON.stringify(huge)) <= MAX_STATE_BYTES, "a worst-case row is trimmed to what decide will send");
});

/**
 * The fallback route of a row whose body is the given text.
 * @param body the row's body
 */
const fallbackOf = (body: string) => fallbackRoute(rowOf({ body }));

test("fallbackRoute: at most 3 files and a command Acceptance is Sonnet/medium; a fourth file, a directory, or no command is Sonnet/high; never Haiku", () => {
  assert.equal(fallbackOf(bodyOf({ region: ["a.ts", "b.ts", "c.ts"] })), "sonnet/medium");
  assert.equal(fallbackOf(bodyOf({ region: ["a.ts", "b.ts", "c.ts", "d.ts"] })), "sonnet/high");
  assert.equal(fallbackOf(bodyOf({ region: ["src/"] })), "sonnet/high", "a directory names every file under it");
  assert.equal(fallbackOf(bodyOf({ acceptance: "" })), "sonnet/high");
  assert.equal(fallbackOf("no sections at all"), "sonnet/high", "an unreadable row is the ordinary profile, not medium");
  const renamed = rowOf({ title: "rename one thing", body: bodyOf({ region: ["a.ts"], doneWhen: ["1. Renamed."] }) });
  assert.notEqual(fallbackRoute(renamed), "haiku/high");
});
