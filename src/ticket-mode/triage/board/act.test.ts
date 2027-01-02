/**
 * HEY-675: the board acts on what a triage run found, within its limits.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { saveMarks } from "../../board-filing/held/marks.ts";
import { finding, NOW } from "../../board-filing/into-ticket/findings-board.test.support.ts";
import { MERGED_PULL } from "../triage.test.support.ts";
import { ACTING, acting, groupOf, HOUR, noted } from "./act.test.support.ts";
import type { Marks } from "./act.test.types.ts";

const FIXED = noted(1, "The retry loop never ends", { verdict: "fixed", proof: { pull: MERGED_PULL } });
const PANEL = noted(2, "Dashboards miss a panel");
const GROUP = groupOf("Dashboards show every panel", [PANEL.id]);
const NOTES = [FIXED, PANEL];

const dismissals = (marks: Marks) => Object.entries(marks.dismissed).map(([id, { reason }]) => [id, reason]);

test("a run that acts closes what has proof, files the group with its notes named, and queues it", async () => {
  const { board, sweep, filed, queued, lines, record } = acting({ notes: NOTES, groups: [GROUP] });
  await sweep();
  assert.deepEqual(dismissals(board.marks()), [[FIXED.id, `triage ${new Date(NOW).toISOString()}: fixed, ${MERGED_PULL}`]]);
  const [ticket] = filed();
  assert.equal(ticket.title, "Dashboards show every panel");
  assert.match(ticket.description, /## Acceptance\n\n- It is wrong\./);
  assert.match(ticket.description, /## Done when/);
  assert.match(ticket.description, /Importance: high/);
  assert.match(ticket.description, /From A11-2's worker/);
  assert.match(ticket.description, /end of Dashboards miss a panel/);
  assert.match(ticket.description, /## Decisions \(automatic answer/);
  assert.deepEqual(board.listed(), []);
  assert.deepEqual(queued, [ticket.key]);
  assert.match(lines.at(-1) ?? "", new RegExp(String.raw`filed 1 tickets \(${ticket.key}\), queued 1 \(${ticket.key}\), closed 1 notes`));
  assert.deepEqual(record().lastRun?.found?.acted, { filed: [ticket.key], queued: [ticket.key], closed: [FIXED.id], added: [] });
});

test("a false \"fixed\" is refused: the note is neither closed nor filed", async () => {
  const claim = noted(1, "The export forgets a column", { verdict: "fixed", proof: { pull: "acme/app#8" } });
  const disputed = noted(2, "The count is off by one", { verdict: "fixed", proof: { pull: MERGED_PULL } });
  const { board, sweep, filed } = acting({ notes: [claim] });
  await sweep();
  const second = acting({ notes: [disputed], fakes: { secondRead: async () => ({ text: '{"answer":"disagrees","reason":"Still there."}', tokens: 1 }) } });
  await second.sweep();
  const third = acting({ notes: [disputed], fakes: { secondRead: async () => { throw new Error("codex is not there"); } } });
  await third.sweep();
  for (const each of [board, second.board, third.board]) assert.deepEqual([dismissals(each.marks()), each.listed().length], [[], 1]);
  assert.deepEqual([filed(), second.filed(), third.filed()], [[], [], []]);
});

const many = Array.from({ length: 15 }, (_, at) => noted(at + 1, `Panel ${at + 1} is missing`));

test("the day's ceilings hold: the rest is filed the next day with no judge asked", async () => {
  const { sweep, clock, asked, filed, queued, board } = acting({ notes: many, groups: many.map(({ id, title }) => groupOf(title, [id])) });
  await sweep();
  assert.deepEqual([filed().length, queued.length, board.listed().length], [12, 8, 3]);
  await sweep();
  assert.deepEqual([filed().length, queued.length], [12, 8], "the same day takes no more");
  clock.now += 24 * HOUR;
  await sweep();
  assert.deepEqual([filed().length, queued.length, board.listed().length], [15, 15, 0]);
  assert.equal(asked.judged.length, 1);
});

test("a tracker that refuses leaves the note held and unmarked, and one filing follows once it accepts", async () => {
  const { sweep, board, filed, record, asked, lines } = acting({ notes: [PANEL], groups: [GROUP] });
  const create = board.tracker.createTicket;
  board.tracker.createTicket = async () => { throw new Error("the issue limit is reached"); };
  await sweep();
  assert.deepEqual([filed(), board.listed(), record().filings.map(({ key }) => key)], [[], [PANEL.id], [undefined]]);
  assert.match(record().lastRun?.found?.failures.join("\n") ?? "", /was not filed: .*the issue limit is reached/);
  assert.match(lines.join("\n"), /triage: failed: .*the issue limit is reached/);
  board.tracker.createTicket = create;
  await sweep();
  await sweep();
  assert.deepEqual([filed().length, board.listed(), asked.judged.length], [1, [], 1]);
});

test("a ticket filed whose findings could not be marked is marked later, and never filed twice", async () => {
  const { sweep, board, filed, record, dependencies } = acting({ notes: [PANEL], groups: [GROUP] });
  const { post } = dependencies;
  let isBroken = true;
  const withNoMarks = async (path: string, body: Readonly<Record<string, unknown>>) => {
    const before = board.marks();
    const [status, answer] = await post(path, body);
    saveMarks(board.stateDir, before);
    return [status, { ...(answer as object), unmarked: "the marks cannot be written" }] as const;
  };
  Object.assign(dependencies, { post: async (path: string, body: Readonly<Record<string, unknown>>) => {
    if (path === "/api/tracker/tickets") return withNoMarks(path, body);
    return path === "/api/filings/merge" && isBroken ? [500, { error: "the marks cannot be written" }] : post(path, body);
  } });
  await sweep();
  assert.deepEqual([record().filings.map(({ unmarked }) => unmarked), board.listed()], [[[PANEL.id]], [PANEL.id]]);
  isBroken = false;
  await sweep();
  assert.deepEqual([filed().length, record().filings.map(({ unmarked }) => unmarked), board.listed()], [1, [undefined], []]);
});

test("a note that gained a finding since it was judged is neither closed nor filed", async () => {
  const group = async () => {
    for (const [at, { title }] of NOTES.entries()) over.board.found(`A11-${at + 7}`, finding(title, { severity: "defect" }));
    return { text: JSON.stringify({ groups: [GROUP] }), usd: 0.5 };
  };
  const over = acting({ notes: NOTES, fakes: { group } });
  await over.sweep();
  assert.deepEqual([dismissals(over.board.marks()), over.filed(), over.board.listed().length], [[], [], 4]);
});

test("with act off a run changes nothing, and what it recorded is acted on once act is on", async () => {
  const off = { ...ACTING, act: false };
  let settings = off;
  const { sweep, board, filed, asked } = acting({ notes: NOTES, groups: [GROUP], changed: { settings: () => settings } });
  await sweep();
  assert.deepEqual([filed(), dismissals(board.marks()), board.listed().length], [[], [], 2]);
  settings = ACTING;
  await sweep();
  assert.deepEqual([filed().length, dismissals(board.marks()).length, board.listed(), asked.judged.length], [1, 1, [], 1]);
});

test("nothing is filed when the tracker has no room, and nothing is done while starts are held back", async () => {
  const full = acting({ notes: [PANEL], groups: [GROUP], changed: { room: () => 0 } });
  await full.sweep();
  assert.deepEqual([full.filed(), full.board.listed()], [[], [PANEL.id]]);
  let isHeld = false;
  const held = acting({ notes: NOTES, groups: [GROUP], changed: { held: () => isHeld }, fakes: { secondRead: async () => { isHeld = true; return { text: '{"answer":"agrees","reason":"ok"}', tokens: 1 }; } } });
  await held.sweep();
  assert.deepEqual([held.filed(), dismissals(held.board.marks())], [[], []]);
});

/** Fifty-two notes of one cause, with `description` as the text of each, or the long one of a worker. */
const rows = (description?: string) => Array.from({ length: 52 }, (_, at) => ({ ...noted(at + 1, `Row ${at + 1} is wrong`), ...(description !== undefined && { description }) }));

/** The titles filed and how many notes stay held after a run over `notes` that may file one ticket. */
async function filedUnderOne(notes: ReturnType<typeof rows>) {
  const over = acting({ notes, groups: [groupOf("Rows are right", notes.map(({ id }) => id))], settings: { ...ACTING, filePerDay: 1 } });
  await over.sweep();
  return [over.filed().map(({ title }) => title), over.board.listed().length];
}

test("a group over one call's limits, of findings or of characters, is filed as several tickets that each count", async () => {
  assert.deepEqual(await filedUnderOne(rows("It is wrong.")), [["Rows are right (1 of 2)"], 2], "50 findings");
  assert.deepEqual(await filedUnderOne(rows()), [["Rows are right (1 of 2)"], 20], "50,000 characters");
});

test("a note in an escalation item's area is left to the person", async () => {
  const persons = noted(1, "Tokens are logged", { escalation: "access" });
  const { sweep, filed, board } = acting({ notes: [persons], groups: [groupOf("Logs hold no token", [persons.id])] });
  await sweep();
  assert.deepEqual([filed(), board.listed(), dismissals(board.marks())], [[], [persons.id], []]);
});

test("a duplicate of an open ticket is added to it while it has no run, and waits while it has one", async () => {
  const again = noted(1, "The run is red", { verdict: "duplicate", duplicateOf: "A11-9" });
  const { sweep, board } = acting({ notes: [again] });
  board.entries.push({ ticket: { key: "A11-9" }, phase: "running" } as never);
  await sweep();
  assert.deepEqual(board.listed(), [again.id]);
  board.entries.length = 0;
  await sweep();
  assert.deepEqual(board.listed(), []);
  assert.match(board.tracker.ticketOf("A11-9")?.description ?? "", /## Decisions \(automatic answer[^)]*\)[\s\S]*end of The run is red/);
});

test("a small note is filed only with two more, and is never queued", async () => {
  const small = [1, 2, 3].map((at) => noted(at, `Word ${at} is misspelt`, { verdict: "small", importance: "low" }));
  const { sweep, filed, queued } = acting({ notes: small, groups: [groupOf("Words are spelt right", small.map(({ id }) => id))] });
  await sweep();
  assert.deepEqual([filed().length, queued], [1, []]);
});

test("a ticket a person took off the queue, or a queue that refuses, is not queued over", async () => {
  let isRefused = true;
  const { sweep, record, lines, dependencies } = acting({ notes: [PANEL], groups: [GROUP] });
  const queued: string[] = [];
  Object.assign(dependencies, { queueTicket: async (key: string) => { if (isRefused) return "the board is full"; queued.push(key); return null; } });
  await sweep();
  assert.match(lines.join("\n"), /was not queued: the board is full/);
  isRefused = false;
  await sweep();
  assert.deepEqual([queued.length, record().filings[0].queuedAt], [1, NOW]);
});

test("a ticket the tracker took and answered with an error is found on the next try, not filed twice", async () => {
  const { sweep, board, filed, record } = acting({ notes: [PANEL], groups: [GROUP] });
  const create = board.tracker.createTicket;
  const search = board.tracker.search;
  board.tracker.search = async (text, options) => {
    const found = await search(text, options);
    return found.map((ticket) => ({ ...ticket, createdAt: new Date(NOW).toISOString() }));
  };
  board.tracker.createTicket = async (input) => {
    await create(input);
    throw new Error("timed out");
  };
  await sweep();
  assert.deepEqual([filed().length, board.listed()], [1, [PANEL.id]]);
  board.tracker.createTicket = create;
  await sweep();
  assert.deepEqual([filed().length, board.listed(), record().filings.map(({ key }) => key)], [1, [], [filed()[0].key]]);
});

test("a note that gained a finding while the board was closing another is not closed with it", async () => {
  const other = noted(2, "Sorting of the export forgets a column", { verdict: "fixed", proof: { pull: MERGED_PULL } });
  const over = acting({ notes: [FIXED, other] });
  const { post } = over.dependencies;
  let isAdded = false;
  Object.assign(over.dependencies, { post: async (path: string, body: Readonly<Record<string, unknown>>) => {
    const answer = await post(path, body);
    const closedFirst = (body.id as string | undefined) === FIXED.id ? other : FIXED;
    if (!isAdded) over.board.found("A11-7", finding(closedFirst.title, { severity: "defect" }));
    isAdded = true;
    return answer;
  } });
  await over.sweep();
  assert.deepEqual([dismissals(over.board.marks()).length, over.board.listed().length], [1, 2]);
});

test("an escalation item's note is not closed, and a proof older than a week closes nothing", async () => {
  const persons = noted(1, "Tokens are logged", { verdict: "fixed", proof: { pull: MERGED_PULL }, escalation: "access" });
  const guarded = acting({ notes: [persons] });
  await guarded.sweep();
  assert.deepEqual(dismissals(guarded.board.marks()), []);
  let settings = { ...ACTING, act: false };
  const late = acting({ notes: [FIXED], changed: { settings: () => settings } });
  await late.sweep();
  settings = ACTING;
  late.clock.now += 8 * 24 * HOUR;
  await late.sweep();
  assert.deepEqual(dismissals(late.board.marks()), []);
});

test("a verdict of exactly a week still closes, with its reason cut to what a dismissal takes", async () => {
  let settings = { ...ACTING, act: false };
  const path = `${"deep/".repeat(120)}retry.ts`;
  const fixed = noted(1, "The retry loop never ends", { verdict: "fixed", proof: { repository: "acme/app", path, line: 1, text: "const retries = 3;" } });
  const { sweep, clock, board } = acting({ notes: [fixed], changed: { settings: () => settings }, fakes: { fileAt: async () => "const retries = 3;\n" } });
  await sweep();
  settings = ACTING;
  clock.now += 7 * 24 * HOUR;
  await sweep();
  assert.deepEqual(dismissals(board.marks()).map(([id, reason]) => [id, reason.length]), [[fixed.id, 500]]);
});
