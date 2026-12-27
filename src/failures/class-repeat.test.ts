import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import { FAILURE_CLASSES_PATH, groupByClass, parseFailureClasses, readClassRepeat, type ClassRepeatFact } from "./class-repeat-program.ts";
import type { TrackerHow } from "./class-repeat.types.ts";
import { HOME_CHECKOUT } from "../project/project-config.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { fakeRow, type FakeRow } from "../plugins/fakes/code-host-rows.ts";

afterEach(() => forgetActivation());

const NOW = Date.parse("2026-10-08T14:00:00Z");
const INDEX = JSON.stringify({ classes: [
  { id: "x", name: "the x failure", guard: "the x detector in CI", guardNote: null },
  { id: "y", name: "the y failure", guard: null, guardNote: "none in force; ordered on #9" },
  { id: "z", name: "the z failure", guard: "the z rule", guardNote: null },
] });
const REPO = "a11ign/a11ign";

/** The runner the live tool hands the code host's operations. The fake acts on its world and never calls it. */
const NO_GH = (): string => { throw new Error("the fake code host runs nothing"); };

test("the index parser takes the shape of the real file and refuses anything else", () => {
  assert.deepEqual(parseFailureClasses(INDEX)?.map((c) => [c.id, c.guard === null]), [["x", false], ["y", true], ["z", false]]);
  for (const bad of ["", "[]", "{}", "{\"classes\":[{\"name\":\"no id\"}]}", "{\"classes\":[{\"id\":\"\"}]}"]) assert.equal(parseFailureClasses(bad), null, bad);
  assert.deepEqual(groupByClass([], [{ number: 1, closedAt: 0, classes: ["a", "b"] }]).map((g) => g.id), ["a", "b"], "one row under two labels is an instance of each");
});

const repeat = (classKey: string) => ({ classKey, refs: ["a", "b"], newestAt: 1 });

test("a ledger counter is no class: it is left out of the groups, a real event kind is grouped, and an unknown key is still a stranger (#4618)", () => {
  assert.deepEqual(groupByClass([], [], [repeat("unclassified"), repeat("unidentified-caller-order")]), [], "both counters are absent");
  const index = [{ id: "hand-reroute", name: "n", guard: null, guardNote: "n" }];
  assert.deepEqual(groupByClass(index, [], [repeat("hand-reroute")]).map((g) => [g.id, g.entry?.id]), [["hand-reroute", "hand-reroute"]], "a real event kind is still grouped");
  assert.deepEqual(groupByClass(index, [], [repeat("unclassified"), repeat("mystery-kind")]).map((g) => [g.id, g.entry]), [["mystery-kind", null]], "an unknown key is a stranger beside a counter");
});

/**
 * Refs of a class from before this time are the defect its guard fixed, so they are no repeat.
 */
const COUNTED_SINCE ="2026-10-08T13:00:00Z";
const COUNTED_INDEX = JSON.stringify({ classes: [{ id: "claim-refused", name: "the claim refused", guard: "the claim guard", guardNote: null, countedSince: COUNTED_SINCE }] });
const at = (iso: string) => Date.parse(iso);
const refLine = (key: string, iso: string, ref: string) => `${key}\t${at(iso)}\t${ref}`;
const countedRepeats = (ledger: string[], index = COUNTED_INDEX) =>
  readClassRepeat(tracker([]).run, REPO, { root: "/project", read: () => index, now: NOW, ledgerPath: "/state/failure-ledger", readLedger: () => ledger.join("\n") });

/**
 * The fake code host in place with `issues` as the rows of its world, newest-updated first as the tracker lists them. `calls()` is every listing of closed rows it was asked for, by the class label it narrowed to.
 * The fake honours the label, the closed state and the page it is asked for, because a fake that answers every query accepts one that asks for the wrong thing.
 * It does not model GitHub's REST listing shapes (an open row or a pull request handed back anyway, a body that is not a list); the plugin's tests cover those.
 * @param issues the rows of the tracker's world
 * @param how how the tracker misbehaves
 * @param how.notAListing makes the listing something that is not a list of rows
 * @param how.fail the message every listing throws
 */
function tracker(issues: Partial<FakeRow>[], { notAListing = false, fail = "" }: TrackerHow = {}) {
  const host = createFakeCodeHost();
  substituteCodeHost(host);
  const { rowsWorld: world } = host;
  for (const issue of issues) world.rows.set(issue.number!, fakeRow(world, issue.number!, issue));
  if (fail) world.failures.set("closedClassRowsOf", new Error(fail));
  if (notAListing) world.tail.classes.notAListing = ["class-rows", "titled-rows"];
  return { run: NO_GH, world, calls: () => world.calls.filter((call) => call.startsWith("closedClassRowsOf")) };
}

test("parseFailureClasses reads countedSince as the time it names, and refuses a value that is not a time", () => {
  assert.equal(parseFailureClasses(COUNTED_INDEX)?.[0].countedSince, at(COUNTED_SINCE));
  assert.equal(parseFailureClasses(INDEX)?.[0].countedSince, undefined, "absent means every ref counts, as it always did");
  assert.equal(parseFailureClasses(JSON.stringify({ classes: [{ id: "x", countedSince: "last tuesday" }] })), null, "a malformed time is a stated gap, not a silent count-everything");
});

test("a ref before countedSince and one after are one occurrence, so no repeat (the guard fixed the earlier one)", () => {
  const fact = countedRepeats([refLine("claim-refused", "2026-10-08T12:00:00Z", "old defect"), refLine("claim-refused", "2026-10-08T13:30:00Z", "new defect")]);
  assert.ok(!("unreadable" in fact));
  assert.deepEqual(fact.ledger, [], "one ref after the line is one occurrence, and the one before it does not count");
});

test("two refs after countedSince are a repeat, and the ref before it is not one of them (the twin of the case above)", () => {
  const fact = countedRepeats([
    refLine("claim-refused", "2026-10-08T12:00:00Z", "old defect"),
    refLine("claim-refused", "2026-10-08T13:30:00Z", "new defect 1"),
    refLine("claim-refused", "2026-10-08T13:40:00Z", "new defect 2"),
  ]);
  assert.ok(!("unreadable" in fact));
  assert.deepEqual(fact.ledger, [{ classKey: "claim-refused", refs: ["new defect 1", "new defect 2"], newestAt: at("2026-10-08T13:40:00Z") }]);
});

test("countedSince is per class: another kind's refs before its line still repeat", () => {
  const fact = countedRepeats([refLine("other-kind", "2026-10-08T12:00:00Z", "a"), refLine("other-kind", "2026-10-08T12:10:00Z", "b")]);
  assert.ok(!("unreadable" in fact) && Array.isArray(fact.ledger));
  assert.deepEqual(fact.ledger.map(({ classKey }) => classKey), ["other-kind"], "a class with no countedSince counts every ref it has");
});

/**
 * Refs a person has read as not the class are left out of its count: the ledger keeps their lines, and the index names them as no occurrence.
 */
const NOT_FINISHABLE_REFS = ["a11ign/a11ign#4690", "a11ign/a11ign#5156", "a11ign/a11ign#5166", "a11ign/a11ign#5409@a11ign/.github#4", "a11ign/a11ign#5462@a11ign/a11ign#5538"];
const FALSE_REFS = NOT_FINISHABLE_REFS.slice(3);
const NOT_FINISHABLE_LINES = NOT_FINISHABLE_REFS.map((ref, i) => refLine("row-not-finishable", `2026-10-08T12:${10 + i}:00Z`, ref));
const notFinishableIndex = (notOccurrences?: unknown) => JSON.stringify({ classes: [{ id: "row-not-finishable", name: "the row not finishable", guard: "the row-finishable check", guardNote: null,
  ...(notOccurrences === undefined ? {} : { notOccurrences }) }] });
const listed = (refs: string[]) => refs.map((ref) => ({ ref, reason: "the step pull request said its row stays open, so the row was finishable" }));
/**
 * The refs a class reads as in the repeats, `undefined` when it is not a repeat at all.
 * @param fact the result of `readClassRepeat`
 * @param classKey the class to read, `row-not-finishable` by default
 */
const refsOf = (fact: ClassRepeatFact, classKey = "row-not-finishable") => {
  assert.ok(!("unreadable" in fact) && Array.isArray(fact.ledger), "the ledger is read");
  return fact.ledger.find((repeat) => repeat.classKey === classKey)?.refs;
};

test("a ref listed in notOccurrences is no occurrence of its class: 3 refs with the list, 5 with it absent as today (agent-org#1551)", () => {
  const withFalse = countedRepeats(NOT_FINISHABLE_LINES, notFinishableIndex(listed(FALSE_REFS)));
  assert.deepEqual(refsOf(withFalse), NOT_FINISHABLE_REFS.slice(0, 3), "the three real refs remain, in order");
  const absent = countedRepeats(NOT_FINISHABLE_LINES, notFinishableIndex());
  assert.deepEqual(refsOf(absent), NOT_FINISHABLE_REFS, "absent, every ref counts, as it always did");
});

test("a ref listed under one class is still counted under another that carries it too: the exclusion is per class (agent-org#1551)", () => {
  const index = JSON.stringify({ classes: [
    { id: "row-not-finishable", name: "the row not finishable", guard: "the row-finishable check", guardNote: null, notOccurrences: listed(FALSE_REFS) },
    { id: "other-kind", name: "another kind", guard: null, guardNote: "none in force" },
  ] });
  const fact = countedRepeats([...NOT_FINISHABLE_LINES, refLine("other-kind", "2026-10-08T12:20:00Z", FALSE_REFS[0]), refLine("other-kind", "2026-10-08T12:21:00Z", "a11ign/a11ign#9")], index);
  assert.deepEqual(refsOf(fact, "other-kind"), [FALSE_REFS[0], "a11ign/a11ign#9"], "the other class lists nothing, so the ref counts under it");
  assert.deepEqual(refsOf(fact), NOT_FINISHABLE_REFS.slice(0, 3), "and it is still left out of the class that lists it");
});

test("a listed ref that is not in the ledger is no error and changes nothing (agent-org#1551)", () => {
  const extra = countedRepeats(NOT_FINISHABLE_LINES, notFinishableIndex(listed([...FALSE_REFS, "a11ign/a11ign#9999"])));
  assert.deepEqual(refsOf(extra), NOT_FINISHABLE_REFS.slice(0, 3));
});

test("a notOccurrences that is not a list of { ref, reason } strings makes the whole index a stated gap (agent-org#1551)", () => {
  const malformed = [
    "a11ign/a11ign#5409",
    [{ ref: "a11ign/a11ign#5409" }],
    [{ ref: 5409, reason: "a number is no ref" }],
    [{ ref: "a11ign/a11ign#5409", reason: "" }],
    [null],
  ];
  for (const notOccurrences of malformed) assert.equal(parseFailureClasses(notFinishableIndex(notOccurrences)), null, `refused: ${JSON.stringify(notOccurrences)}`);
  const parsedIndex = parseFailureClasses(notFinishableIndex(listed(FALSE_REFS)));
  assert.deepEqual(parsedIndex?.[0].notOccurrences, listed(FALSE_REFS), "a well-formed list is read as given");
  assert.equal(parseFailureClasses(notFinishableIndex())?.[0].notOccurrences, undefined, "absent is no list at all");
  assert.ok("unreadable" in countedRepeats(NOT_FINISHABLE_LINES, notFinishableIndex(FALSE_REFS)), "read through the gate, the index is a stated gap, not 5 refs and not no repeat");
});

test("listing all but one ref of a class reads as no repeat: the order is not raised for one (agent-org#1551)", () => {
  const leftIndex = notFinishableIndex(listed(NOT_FINISHABLE_REFS.slice(1)));
  const oneLeft = countedRepeats(NOT_FINISHABLE_LINES, leftIndex);
  assert.equal(refsOf(oneLeft), undefined, "one ref left is one occurrence");
  const pair = [refLine("other-kind", "2026-10-08T12:20:00Z", "a"), refLine("other-kind", "2026-10-08T12:21:00Z", "b")];
  const pairIndex = JSON.stringify({ classes: [{ id: "other-kind", name: "another kind", guard: null, guardNote: "none in force", notOccurrences: listed(["a"]) }] });
  assert.equal(refsOf(countedRepeats(pair, pairIndex), "other-kind"), undefined, "two refs with one listed is one occurrence");
});

const REAL = join(HOME_CHECKOUT, FAILURE_CLASSES_PATH);
test("the project's real failure-classes.json parses and every class has an id, a name and a guard or a guardNote",
  { skip: existsSync(REAL) ? false : `${REAL} is absent on this host (the project checkout is not at a commit that has the seed, #4125)` }, () => {
    const index = parseFailureClasses(readFileSync(REAL, "utf8"));
    assert.ok(index !== null && index.length > 0, "the file is an index with at least one class");
    for (const c of index) assert.ok(c.name !== "" && (c.guard !== null || (c.guardNote ?? "") !== ""), `${c.id} has a name and a guard or a guardNote`);
  });
