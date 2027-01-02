/**
 * HEY-160: held filings are deduplicated into groups before they are shown
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { test } from "node:test";

import { compareCodeUnits } from "../../../lib/code-unit-order.ts";
import { present } from "../../../lib/present.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { testEach } from "../../../lib/test-each.ts";
import { groupHeld, heldPath, loadHeld, saveHeld, tokensOf } from "./held.ts";
import type { HeldEntry } from "./held.types.ts";
import { REAL_HELD } from "./held-titles.test.support.ts";

const entry = (id: string, title: string, extra: Partial<HeldEntry> = {}): HeldEntry => ({ id, title, runKey: `HEY-${id}`, why: "cap", escalation: null, since: null, ...extra });
const PNPM = ["HEY-28", "HEY-110", "HEY-128", "HEY-130"];

test("HEY-160: the 51 real titles make one group of the four pnpm 12 findings, and every other title stands alone", () => {
  const groups = groupHeld(REAL_HELD);
  assert.equal(REAL_HELD.length, 51);
  const many = groups.filter(({ members }) => members.length > 1);
  assert.equal(many.length, 1);
  assert.deepEqual(many[0].members.map(({ runKey }) => runKey), [...PNPM].toSorted((a, b) => REAL_HELD.findIndex(({ runKey }) => runKey === a) - REAL_HELD.findIndex(({ runKey }) => runKey === b)));
  assert.equal(groups.length, 48);
});

test("HEY-160: the group of the four stands for them by its oldest member, which is the first held when none has a time", () => {
  const group = present(groupHeld(REAL_HELD).find(({ members }) => members.length > 1), "the group of more than one held entry");
  assert.equal(group.id, group.members[0].id);
  assert.equal(group.title, group.members[0].title);
  assert.equal(group.why, "cap");
});

test("HEY-160: an escalation finding never groups with a cap-held one, however alike their titles", () => {
  const title = "installed-layout.test.ts fails on a host whose pnpm is 12 and not the pinned 10.34.5";
  const groups = groupHeld([entry("1", title), entry("2", title, { why: "escalation", escalation: "access" }), entry("3", title, { why: "moved" })]);
  assert.deepEqual(groups.map(({ members }) => members.length), [1, 1, 1]);
});

test("HEY-160: the oldest member stands for its group, and one never seen stands after one that was", () => {
  const title = "installed-layout.test.ts fails on a host whose pnpm is 12 and not the pinned 10.34.5";
  const [group] = groupHeld([entry("1", title, { since: null }), entry("2", title, { since: 500 }), entry("3", title, { since: 900 })]);
  assert.deepEqual({ id: group.id, since: group.since, members: group.members.map(({ id }) => id) }, { id: "2", since: 500, members: ["2", "1", "3"] });
});

test("HEY-160: titles share too little to join: two shared tokens, or a heavy title that holds a light one's few words", () => {
  const groups = groupHeld([entry("1", "fix(a): the voice plugin rows name project.json"), entry("2", "fix(b): the voice helper build never completed on macOS")]);
  assert.equal(groups.length, 2);
});

test("HEY-160: a chain joins the first with the third through the second, as the rule is single-link", () => {
  const first = "pnpm 12 breaks installed-layout.test.ts install check";
  const second = "pnpm 12 breaks installed-layout.test.ts install check and the host doctor reports";
  const third = "installed-layout.test.ts install check and the host doctor reports pnpm";
  assert.equal(groupHeld([entry("1", first), entry("2", second), entry("3", third)]).length, 1);
});

test("HEY-160: tokens drop a commit prefix, stop words, punctuation at their ends and one-letter words that hold no digit", () => {
  assert.deepEqual([...tokensOf("fix(agent-org): The test (a) fails on pnpm 12.x, not 10.34.5.")].toSorted(compareCodeUnits), ["10.34.5", "12.x", "fails", "pnpm", "test"]);
});

test("HEY-160: held filings are written beside the file and read back, and a file that is not a list THROWS", () => {
  const directory = temporaryDirectory("held-filings-");
  assert.deepEqual(loadHeld(directory), []);
  saveHeld(directory, REAL_HELD.slice(0, 3));
  assert.deepEqual(loadHeld(directory), REAL_HELD.slice(0, 3));
  writeFileSync(heldPath(directory), "{}");
  assert.throws(() => loadHeld(directory), /is not a list of the board's held filings/);
});

test("HEY-265: a detector's items and requests to the ticket writer each stand alone, however alike, so none is recorded under another's ticket", () => {
  const stalled = ["1", "2"].map((number) => entry(`stalled:${number}`, `stalled: https://github.com/a11ign/a11ign/pull/${number}`, { runKey: null }));
  const requests = ["a", "b"].map((id) => entry(`writer-request:HEY-1:${id}`, "write a ticket for the stale pool lock"));
  assert.equal(groupHeld([...stalled, ...requests]).length, 4);
});

const PLACE = { files: ["src/a/b.ts"], names: ["three quoted words"], paths: ["packages/c/src"] };
const placed = (id: string, title: string, extra: Partial<HeldEntry> = {}): HeldEntry => entry(id, title, { place: PLACE, ...extra });
const APART = ["the sidebar leaks a listener", "uploads answer success on a failure", "search ignores every accent"];

test("HEY-628: findings at one place are one group, and it keeps every id", () => {
  const groups = groupHeld([placed("1", APART[0]), placed("2", APART[1]), entry("3", APART[2])]);
  assert.deepEqual(groups.map(({ members }) => members.map(({ id }) => id)), [["1", "2"], ["3"]]);
});

testEach("HEY-628: the place does not join what titles may not join either", [
  { name: "one worker's two findings", other: { runKey: "HEY-1" } },
  { name: "a gathered finding", other: { why: "gathered" } },
  { name: "a finding of another class", other: { why: "escalation", escalation: "access" } },
] as const, ({ other }) => {
  assert.equal(groupHeld([placed("1", APART[0]), placed("2", APART[1], other)]).length, 2);
});

test("HEY-628: a third finding at their place does not chain one worker's two findings", () => {
  const groups = groupHeld([placed("1", APART[0]), placed("2", APART[1], { runKey: "HEY-1" }), placed("3", APART[2])]);
  assert.deepEqual(groups.map(({ members }) => members.map(({ id }) => id)), [["1", "3"], ["2"]]);
});

test("HEY-628: a third finding with a title like both does not chain one worker's two findings", () => {
  const first = "pnpm 12 breaks installed-layout.test.ts install check";
  const middle = "pnpm 12 breaks installed-layout.test.ts install check and the host doctor reports";
  const last = "installed-layout.test.ts install check and the host doctor reports pnpm";
  const groups = groupHeld([entry("1", first), entry("2", middle), entry("3", last, { runKey: "HEY-1" })]);
  assert.deepEqual(groups.map(({ members }) => members.map(({ id }) => id)), [["1", "2"], ["3"]]);
});

test("HEY-628: a held finding's place is read back, and a place of another shape is no held filing", () => {
  const directory = temporaryDirectory("held-filings-");
  saveHeld(directory, [placed("1", APART[0])]);
  assert.deepEqual(loadHeld(directory)[0].place, PLACE);
  for (const place of [{ ...PLACE, names: [1] }, { files: [], names: [] }, "src/a/b.ts"]) {
    writeFileSync(heldPath(directory), JSON.stringify([{ ...placed("1", APART[0]), place }]));
    assert.throws(() => loadHeld(directory), /is not a list of the board's held filings/);
  }
});

test("HEY-523: findings seen once group with their own kind alone", () => {
  const title = "installed-layout.test.ts fails on a host whose pnpm is 12 and not the pinned 10.34.5";
  const groups = groupHeld([entry("1", title, { why: "one-page" }), entry("2", title, { why: "one-page" }), entry("3", title, { why: "one-reading" }), entry("4", title)]);
  assert.deepEqual(groups.map(({ members }) => members.length), [2, 1, 1]);
});

test("HEY-720: a held filing's places are a list of texts, or it is not read as held", () => {
  const directory = temporaryDirectory("held-places-");
  saveHeld(directory, [entry("1", "a reason", { places: ["a"] })]);
  assert.deepEqual(loadHeld(directory)[0].places, ["a"]);
  saveHeld(directory, [entry("1", "a reason", { places: [5] as never })]);
  assert.throws(() => loadHeld(directory), /is not a list of the board's held filings/);
});
