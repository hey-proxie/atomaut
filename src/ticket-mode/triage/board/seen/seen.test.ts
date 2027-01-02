/**
 * HEY-675: what `check_in` and the monitoring figures are told of triage: its last run, the notes it left for the owner and the ones it closed
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { testEach } from "../../../../lib/test-each.ts";
import { heldFindingsLine } from "../../../../mcp/check-in/held-findings.ts";
import { triageFigures } from "../../../board-figures/figures.ts";
import { findingsBoard, NOW } from "../../../board-filing/into-ticket/findings-board.test.support.ts";
import { filingsRoute, filingsWithTriageRoute } from "../../../board-filing/route.ts";
import type { FilingsView } from "../../../board-filing/route.types.ts";
import { QueueDatabase } from "../../../queue-store/database.ts";
import { emptyQueue } from "../../../queue-store/queue.ts";
import { recordTriage } from "../../../queue-store/triage-runs.ts";
import type { TriageRun } from "../../../queue-store/triage-runs.types.ts";
import type { TriageSettings } from "../../../settings/index.types.ts";
import { MERGED_PULL } from "../../triage.test.support.ts";
import { ACTING, acting, groupOf, HOUR, noted } from "../act.test.support.ts";
import type { Acted, ActedOver } from "../act.test.types.ts";
import { triageFigureReads } from "./seen.ts";
import type { RecordedAsk, SeenFigure, Told, TriageOn } from "./seen.types.ts";

const FIXED = noted(1, "The retry loop never ends", { verdict: "fixed", proof: { pull: MERGED_PULL } });
const FIRST = noted(2, "The export drops its header row", { verdict: "file" });
const SECOND = noted(3, "An import of quoted commas splits the cell", { verdict: "file" });
const UNSURE = noted(4, "Logins sometimes take a minute", { verdict: "unsure" });
const NOTES = [FIXED, FIRST, SECOND, UNSURE];
const GROUPS = [groupOf("The CSV code ignores quoting", [FIRST.id, SECOND.id])];
const OFF_ACT = { ...ACTING, act: false };

/** A board that has made one run over the notes, with the fields of `over`. */
async function ran(over: Partial<ActedOver> = {}): Promise<Acted> {
  const made = acting({ notes: NOTES, groups: GROUPS, ...over });
  await made.sweep();
  return made;
}

/** What `check_in` reads of triage on `made`, with its settings as `settings`, asserted on. */
async function seenOn(made: Acted, settings?: TriageSettings): Promise<TriageOn> {
  const { triage } = await viewOf(made, settings);
  assert.equal(triage?.state, "on");
  return triage as TriageOn;
}

/** What `check_in` reads of the `board` of a made run at the time of its `clock`, with its settings as `settings`. */
async function viewOf({ board, clock }: Pick<Acted, "board" | "clock">, settings: TriageSettings | undefined = ACTING): Promise<FilingsView> {
  const filings = { stateDir: board.stateDir, now: () => clock.now, triage: settings };
  const answer = await filingsWithTriageRoute(filings, { method: "GET", path: "/api/filings", query: new URLSearchParams("state=held&triage=1") });
  return (answer as [number, FilingsView])[1];
}

test("HEY-675: after a run that acted, check_in says what it filed, closed and left, and lists each with what would settle it or its proof", async () => {
  const made = await ran();
  assert.equal(await lineOf(made), "Triage: last ran 3 h 0 min ago: filed 2, closed 1, left 1 for you");
  const seen = await seenOn(made);
  assert.deepEqual(seen.forOwner, [{ id: UNSURE.id, title: UNSURE.title, settles: "It is wrong." }]);
  assert.deepEqual(seen.closed.map(({ id, title }) => [id, title]), [[FIXED.id, FIXED.title]]);
  assert.match(seen.closed[0].proof, /^triage .*: fixed, acme\/app#7$/);
  assert.deepEqual(seen.wouldClose, []);
});

test("HEY-675: with act off, the line says what it would have done, never that it did it, and lists what it would close", async () => {
  const made = await ran({ settings: OFF_ACT });
  assert.equal(await lineOf(made, OFF_ACT), "Triage: last ran 3 h 0 min ago: would file 2, would close 1, left 1 for you");
  const seen = await seenOn(made, OFF_ACT);
  assert.deepEqual([seen.closed, seen.wouldClose], [[], [{ id: FIXED.id, title: FIXED.title, proof: "fixed, acme/app#7" }]]);
});

test("HEY-675: a run that failed is said with its reason, before the last good one", async () => {
  let isBroken = false;
  const made = acting({
    notes: NOTES, groups: GROUPS,
    changed: { code: async () => {
      if (isBroken) throw new Error("the clones are gone");
      return { repositories: [{ slug: "acme/app", clone: "/nowhere", commit: "abc123" }], merged: [], failures: [] };
    } },
  });
  await made.sweep();
  isBroken = true;
  made.clock.now += HOUR;
  made.board.found("A11-5", { title: "The export forgets a column", description: "It does.", existing: null, escalation: null });
  await made.sweep();
  assert.equal(await lineOf(made), "Triage: the last run failed 3 h 0 min ago: the clones are gone; the last good run 4 h 0 min ago: filed 2, closed 1, left 1 for you");
});

test("HEY-675: a verdict the second reader disagrees with is left for the owner with the reader's reason", async () => {
  const made = await ran({ notes: [FIXED], groups: [], fakes: { secondRead: async () => ({ text: JSON.stringify({ answer: "disagrees", reason: "the loop is still unbounded" }), tokens: 1 }) } });
  const seen = await seenOn(made);
  assert.deepEqual(seen.forOwner, [{ id: FIXED.id, title: FIXED.title, settles: "the second reader disagrees that it is fixed: the loop is still unbounded" }]);
});

test("HEY-675: an unsure note whose second try is to come is not yet the owner's", async () => {
  const awaited = noted(1, "Logins sometimes take a minute", { verdict: "unsure", settledBy: MERGED_PULL });
  const made = await ran({ notes: [awaited], groups: [] });
  const { forOwner } = await seenOn(made);
  assert.deepEqual(forOwner, []);
});

/** A run that started at `at`, judged `notes` notes and filed the tickets `filed`, closing those `closed`, with the fields of `over`. */
const recorded = (at: number, { notes, closed = [], over = {} }: RecordedAsk): TriageRun =>
  ({ at, state: "done", due: "idle", notes, endedAt: at, found: { groups: [], refusedGroups: 0, closing: [], left: 0, unjudged: [], failures: [], usd: 0, readerTokens: 0, acted: { filed: [], queued: [], closed, added: [] } }, ...over });

/** A board whose record holds `runs`, with what `check_in` says of triage an hour after `NOW`, and its figures. */
async function toldOf(runs: readonly TriageRun[]): Promise<Told> {
  const board = findingsBoard();
  mkdirSync(join(board.stateDir, "tickets"), { recursive: true });
  QueueDatabase.make(join(board.stateDir, "tickets", "board.db"), emptyQueue(2), () => {}).close();
  for (const run of runs) recordTriage({ stateDir: board.stateDir }, run);
  const made = { board, clock: { now: NOW } };
  return { line: await lineOf(made, ACTING), notes: notesOf(await figuresOf(made, ACTING)) };
}

/** The triage line `check_in` words three hours after the time of `made`, with its settings as `settings`. */
async function lineOf(made: Pick<Acted, "board" | "clock">, settings?: TriageSettings): Promise<string | undefined> {
  const value = await viewOf(made, settings);
  return heldFindingsLine({ value, failure: null }, made.clock.now + 3 * HOUR)[1];
}

test("HEY-675: a later run that only did what was left does not hide the counts of the run that judged", async () => {
  const told = await toldOf([recorded(NOW - HOUR, { notes: 5, closed: ["a", "b"] }), recorded(NOW, { notes: 0 })]);
  assert.deepEqual(told, { line: "Triage: last ran 4 h 0 min ago: filed 0, closed 2, left 0 for you", notes: [["filed", 0], ["closed", 2], ["left_for_owner", 0]] });
});

test("HEY-675: a stopped run that closed notes is told with its own counts, the same in check_in and the figures", async () => {
  const told = await toldOf([recorded(NOW - HOUR, { notes: 5, closed: ["a", "b"] }), recorded(NOW, { notes: 5, closed: ["c"], over: { state: "stopped" } })]);
  assert.deepEqual(told, { line: "Triage: the last run was stopped 3 h 0 min ago, as starts were held back: filed 0, closed 1, left 0 for you", notes: [["filed", 0], ["closed", 1], ["left_for_owner", 0]] });
});

test("HEY-675: with no run left that judged, a run that only did what was left is still told as a run", async () => {
  const { line } = await toldOf([recorded(NOW, { notes: 0 })]);
  assert.equal(line, "Triage: last ran 3 h 0 min ago: filed 0, closed 0, left 0 for you");
});

testEach("HEY-675: a board where triage is not running says which way", [
  { name: "no block", settings: undefined, said: "Triage: off" },
  { name: "not enabled", settings: { ...ACTING, enabled: false }, said: "Triage: off" },
  { name: "no goal", settings: { ...ACTING, goal: "" }, said: "Triage: on, but no goal is stated (tickets.triage.goal)" },
  { name: "no run yet", settings: ACTING, said: "Triage: on, not run yet" },
], async ({ settings, said }) => {
  const board = findingsBoard();
  const filings = { stateDir: board.stateDir, now: () => 0, triage: settings };
  const answer = await filingsWithTriageRoute(filings, { method: "GET", path: "/api/filings", query: new URLSearchParams("triage=1") }) as [number, FilingsView];
  assert.equal(heldFindingsLine({ value: answer[1], failure: null }, 0)[1], said);
});

test("HEY-675: the list of filings reads the triage record only when asked for it", async () => {
  const { board, clock } = await ran();
  const filings = { stateDir: board.stateDir, now: () => clock.now, triage: ACTING };
  const request = { method: "GET", path: "/api/filings", query: new URLSearchParams("state=held") };
  assert.equal(filingsWithTriageRoute(filings, request), undefined);
  assert.equal(((filingsRoute(filings, request) as [number, FilingsView])[1]).triage, undefined);
});

test("HEY-675: a record that cannot be read is said, and is not taken for one with no run, and the figures say so once", async () => {
  const made = await ran();
  writeFileSync(join(made.board.stateDir, "tickets", "board.db"), "not a database, and long enough to be read as one: ".repeat(20));
  assert.match((await lineOf(made)) ?? "", /^Triage: not read \(/);
  const lines: string[] = [];
  const ask = { stateDir: made.board.stateDir, settings: ACTING, now: made.clock.now };
  await triageFigureReads(ask, (line) => { lines.push(line); });
  await triageFigureReads(ask, (line) => { lines.push(line); });
  assert.deepEqual(lines.map((line) => line.startsWith("monitoring: triage could not be read for the board's figures: ")), [true]);
});

/** The figures of the `board` of a made run at the time of its `clock`, with its settings as `settings`, as name, result and value. */
async function figuresOf({ board, clock }: Pick<Acted, "board" | "clock">, settings: TriageSettings): Promise<SeenFigure[]> {
  const reads = await triageFigureReads({ stateDir: board.stateDir, settings, now: clock.now }, () => {});
  assert.ok(reads !== null);
  return triageFigures("h", reads).map(({ labels, value }) => [labels.__name__, ...(labels.result === undefined ? [] : [labels.result]), value]);
}

const notesOf = (figures: readonly SeenFigure[]) => figures.filter(([name]) => name === "atomaut_triage_notes").map(([, result, value]) => [result, value]);

test("HEY-675: the figures are those of check_in: the last run, its notes and what is held", async () => {
  const made = await ran();
  const figures = await figuresOf(made, ACTING);
  assert.deepEqual(notesOf(figures), [["filed", 2], ["closed", 1], ["left_for_owner", 1]]);
  assert.deepEqual(figures.filter(([name]) => name !== "atomaut_triage_notes"), [["atomaut_triage_held_findings", 1], ["atomaut_triage_last_run_at_seconds", made.clock.now / 1000]]);
});

test("HEY-675: with triage off only the two figures on what is held are sent, the oldest serious one's as its time", async () => {
  const board = findingsBoard();
  board.hold({ id: "found:A11-1:aa", title: "the timer never fires", runKey: "A11-1", severity: "defect", since: 5000 });
  assert.deepEqual(await figuresOf({ board, clock: { now: 9000 } }, { ...ACTING, enabled: false }), [["atomaut_triage_held_findings", 1], ["atomaut_triage_oldest_serious_at_seconds", 5]]);
});

test("HEY-675: with act off the figures name what would have been filed and closed as such", async () => {
  const made = await ran({ settings: OFF_ACT });
  assert.deepEqual(notesOf(await figuresOf(made, OFF_ACT)), [["would_file", 2], ["would_close", 1], ["left_for_owner", 1]]);
});
