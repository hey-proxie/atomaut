/**
 * #1219: 311 CLOSED ROWS ADVERTISE A LIVE STATUS, AND THE INSTRUMENT WATCHING FOR IT COULD NOT SEE IT.
 *
 * Measured 2026-09-13 across 444 board items, driving the GraphQL query that returns issue STATE rather
 * than `gh project item-list`, which does not carry it:
 *
 * ```
 *  220  In progress / CLOSED
 *   69  Done        / CLOSED
 *   45  Ready       / CLOSED
 *   32  Backlog     / OPEN
 * ```
 *
 * **`Done` is the exception rather than the resting state**, and the board's most populated live column
 * is entirely finished work. A session reading the board to find work reads 220 rows that are done.
 *
 * **HALF THE ROW IS THE INSTRUMENT.** The health check asked `label -> Status` in two directions and
 * never `Status -> label`, so it reported clean while every row disagreed in the direction it did not
 * test. That is #1193's one-directional pin, six hours later, inside the thing watching for it.
 *
 * IMPORTS ONLY PURE MODULES, DELIBERATELY. `board-snapshot.ts` is where this classifier's sibling
 * lives, and its closure carries a `token` -- so a test importing it would make this row's own
 * acceptance command refused in the job that runs acceptance commands. #1009 records that; the remedy
 * is placement, and `deriveClosureRequirements` on the new module returns `[]`.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { boardItemsPageOf } from "../../../plugins/github/rows/board-rows/project-items.ts";
import { RESTING_STATUS, statusCensus, statusContradictions, vocabularyDrift, WRITTEN_STATUSES }
  from "../../board-snapshot/board-status-health.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { moduleSource } from "../../lib/source-reading/source-text-reads.ts";

/** The shape the real query returns, with the numbers this row measured. */
const REAL_SHAPE = [
  { number: 1, state: "CLOSED", status: "In progress" },
  { number: 2, state: "CLOSED", status: "Ready" },
  { number: 3, state: "CLOSED", status: "Done" },
  { number: 4, state: "OPEN", status: "Backlog" },
  { number: 5, state: "OPEN", status: "Ready" },
  { number: 6, state: "OPEN", status: null },
];

test("#1219 clause 1: a closed row at a live Status is reported, and named", () => {
  const { closedButLive } = statusContradictions(REAL_SHAPE);
  const census = statusCensus(REAL_SHAPE);
  assert.match(census, /6 item\(s\) examined/, `census did not report the population:\n${census}`);
  assert.deepEqual(closedButLive.map((i) => i.number), [1, 2],
    "a closed row whose Status is not Done is advertising work that is finished");
});

test("#1219 clause 2: the OTHER direction is a separate failure, not the same check", () => {
  const { openButDone } = statusContradictions([
    { number: 7, state: "OPEN", status: "Done" },
    { number: 8, state: "OPEN", status: "Ready" },
  ]);
  assert.deepEqual(openButDone.map((i) => i.number), [7],
    "an OPEN row at Done advertises finished work that is not finished -- the reverse error, and it "
    + "must be its own finding rather than folded into the closed-row count");
  assert.deepEqual(statusContradictions([{ number: 7, state: "OPEN", status: "Done" }]).closedButLive, []);
});

test("#1219 clause 3: a row with NO Status is not an offender in either direction", () => {
  const { closedButLive, openButDone } = statusContradictions([
    { number: 9, state: "CLOSED", status: null },
    { number: 10, state: "OPEN", status: null },
  ]);
  assert.deepEqual([closedButLive, openButDone], [[], []],
    "a row with no Status is unclassified, never assumed -- the same distinction as `unstamped` in the "
    + "provision stamp: 'I could not ask' and 'it matches' are different answers");
});

test("#1219: the Status vocabulary is INJECTED, so a renamed column fails loudly here", () => {
  const items = [{ number: 11, state: "CLOSED", status: "Shipped" }];
  assert.deepEqual(statusContradictions(items, { done: "Shipped" }).closedButLive, [],
    "with `Shipped` named as the done state, a closed row at Shipped is correct");
  assert.deepEqual(statusContradictions(items).closedButLive.map((i) => i.number), [11],
    "and with the default it is an offender -- so the vocabulary is really an input, not decoration");
});

test("#1219: the board query REQUESTS state -- fixtures cannot witness what the query asks for", () => {
  const asked: string[] = [];
  boardItemsPageOf({ owner: "a11ign", number: 9, cursor: null, run: (commandArguments) => { asked.push(...commandArguments); return "{}"; } });
  const query = asked.find((argument) => argument.startsWith("query=")) ?? "";
  const selection = /content\s*\{[^}]*on Issue\s*\{([^}]*)\}/.exec(query);
  assert.ok(selection, "the Issue selection set moved or was renamed -- update this to find it, not to pass");
  assert.match(selection[1], /\bstate\b/,
    "the query does not ask for `state`, so every item arrives without it and `statusContradictions` "
    + "classifies nothing -- silently, because the fixtures in this file supply the field themselves and "
    + "would keep passing. That is the defect #1219 is about, in #1219's own guard");
});

test("#1228: an unboarded closed row is its own outcome, in neither existing list", () => {
  const { closedButLive, openButDone, closedUnboarded } = statusContradictions([
    { number: 1, state: "CLOSED", status: null },
    { number: 2, state: "CLOSED", status: "Ready" },
    { number: 3, state: "OPEN", status: null },
  ]);
  assert.deepEqual(closedUnboarded.map((i) => i.number), [1],
    "a CLOSED row with no Status is reported -- it was invisible, and invisible is not clean");
  assert.deepEqual(closedButLive.map((i) => i.number), [2],
    "and it does NOT migrate into the live list: the remedies differ, so one list with two would tell a "
    + "caller to correct a Status that does not exist");
  assert.deepEqual(openButDone, [],
    "an OPEN row with no Status is not any of the three -- nobody has said anything about it");
});

test("#1228: the third list is EMPTY rather than absent when there is nothing to report", () => {
  const contradictions = statusContradictions([{ number: 4, state: "CLOSED", status: "Done" }]);
  assert.deepEqual(contradictions.closedUnboarded, [],
    "an empty array, not undefined: a caller destructuring a missing key gets the same silence as a "
    + "clean board, which is the failure mode this row exists to end");
});

const readSource = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const codeLines = (s: string) => s.split("\n").filter((line) => !/^\s*(\*|\/\/)/.test(line));

test("#1996: the resting status has exactly one copy, and the settle path spells no second one", () => {
  const health = readSource("../../board-snapshot/board-status-health.ts");
  const settle = readSource("../../close-rows-for-merged-pr/settle-closed-status.ts");
  assert.equal(codeLines(health).filter((line) => line.includes('"Done"')).length, 1,
    'board-status-health.ts must spell "Done" exactly once -- the RESTING_STATUS declaration. A second '
    + "copy is how the settle path and the classifier came to agree about a name the board did not have");
  assert.deepEqual(codeLines(settle).filter((line) => line.includes('"Done"')), [],
    "and settle-closed-status.ts must spell it NONE: it imports the name instead");
  assert.equal(RESTING_STATUS, "Done",
    "pinned as a literal on purpose -- asserting it equals itself would be the defect this row is about");
});

test("#1996: WRITTEN_STATUSES is the set the writers actually send, derived from their source", () => {
  const writers = ["row-claim/claim-writes/label-claim.ts", "row-file/row-file.ts", "close-rows-for-merged-pr/settle-closed-status.ts"];
  const sent = new Set<string>();
  for (const writer of writers) {
    const source = readFileSync(new URL(`../../${writer}`, import.meta.url), "utf8");
    for (const m of source.matchAll(/moveStatus\(\s*\w+\s*,\s*"([^"]+)"/g)) sent.add(m[1]);
  }
  const rowFile = moduleSource("row-file.ts");
  for (const m of rowFile.matchAll(/status:\s*"(Backlog|Ready)"/g)) sent.add(m[1]);
  sent.add(RESTING_STATUS);
  assert.deepEqual([...sent].toSorted(compareCodeUnits), [...WRITTEN_STATUSES].toSorted(compareCodeUnits),
    "every Status name some writer sends must be in WRITTEN_STATUSES, and nothing else -- the drift "
    + "check is only as wide as this list, so a name missing here is a write nobody is watching");
  assert.ok(sent.size >= 4, "POSITIVE CONTROL: the derivation found writers, rather than matching nothing");
});

test("#1996: vocabularyDrift names what the code writes and the board will not take", () => {
  const asMeasured = ["Backlog", "Ready", "In progress", "Blocked", "Fleet-gated"];
  assert.deepEqual(vocabularyDrift(asMeasured).missing, ["Done"],
    "the whole defect, in one call: the one name the settle path writes is the one the board lacked");
  const repaired = [...asMeasured, "Done"];
  assert.deepEqual(vocabularyDrift(repaired).missing, [],
    "and the board as this row left it drifts in no direction");
  assert.deepEqual(vocabularyDrift([]).missing, [...WRITTEN_STATUSES],
    "a field offering nothing is total drift -- a real answer, and distinct from the read that failed");
});

test("#1996: a name the board offers and nobody writes is NOT drift", () => {
  assert.deepEqual(vocabularyDrift([...WRITTEN_STATUSES, "Blocked", "Fleet-gated", "Icebox"]).missing, [],
    "only the direction that breaks a write is reported");
});

test("#1996: a read that FAILED is refused, never reported as a board that lost its vocabulary", () => {
  for (const notRead of [null, undefined]) {
    assert.throws(() => vocabularyDrift(notRead as unknown as string[]), /not a board that drifted/,
      `${notRead} means nobody asked; returning every written name as missing would read as the loudest `
      + "possible finding, sourced from the absence of a measurement");
  }
});
