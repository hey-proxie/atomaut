/**
 * HEY-265: the daily cap delays held findings and never buries them: they drain by severity and age, duplicates and finished steps leave the list, and what a person decides stays a person's
 */
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { changeUpkeep, loadUpkeep, NO_UPKEEP, saveUpkeep } from "../tracker-upkeep/state.ts";
import { findingHash, FOUND_FILE } from "./agent-filing/found.ts";
import { WRITER_REQUEST_FILE, writerRequestId } from "./agent-filing/writer-requests.ts";
import { loadHeld, saveHeld } from "./held/held.ts";
import { loadLedger, utcDay } from "./ledger.ts";
import { filingsRoute } from "./route.ts";
import type { FilingsView } from "./route.types.ts";
import { QUIET_MS, syncBoardFiling } from "./sweep.ts";
import type { RunPass, SearchOptions, WriterSlot } from "./sweep-drain.test.types.ts";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.UTC(2026, 11, 17, 8);
const RUNS = ["A11-1", "A11-2", "A11-3"];
const LEAK = "the sidebar leaks a listener on every navigation";
const SWEEP_TICKET = "fix(sweep): the page sweep skips the first element of every page";
const SWEEP_FOUND = "The page sweep skips a page's first element on every run";
const finding = (title: string, over: Record<string, unknown> = {}) => ({ title, description: `${title}: what, where, evidence`, existing: null, escalation: null, ...over });

/** Eight findings no two of which read as one defect, by how serious each is: the two least serious last. */
const EIGHT = [
  ["a timer never fires", "defect"], ["upload answers success on a 500", "silent-failure"], ["pager drops one page", "defect"], ["login loses its cookie", "defect"],
  ["export writes empty rows", "defect"], ["search ignores accents", "silent-failure"], ["tidy queue helpers", "follow-up"], ["restart command undocumented", "docs"],
] as const;

/** A board whose tracker holds `active` of `limit`, with {@link EIGHT} found, the least serious first in its files and the oldest. */
function limitedBoard(active: number, limit: number | null) {
  const board = boardOf(10);
  saveUpkeep(board.stateDir, { countedAt: T0, active, limit, archivedAt: T0 });
  const found = EIGHT.map(([title, severity]) => finding(title, { severity }));
  board.found("A11-1", found.slice(6), T0 - 2 * DAY);
  board.found("A11-2", found.slice(3, 6), T0 - DAY);
  board.found("A11-3", found.slice(0, 3), T0 - DAY);
  return board;
}

/**
 * A board of {@link RUNS} over a fake tracker, whose search answers every open ticket for any words, as a tracker that ranks by likeness does.
 * @param dailyCap how many tickets a day it files
 * @param over what of the tracker a test replaces
 */
function boardOf(dailyCap: number, over: Partial<TicketSource> = {}) {
  const stateDirectory = temporaryDirectory("sweep-drain-");
  const tracker = createFakeTracker(RUNS.map((key) => fakeTicket(key, { team: "A11", title: `Run ${key}` })));
  tracker.setFiling({ teams: ["A11"], labels: { A11: ["Ticket mode"] } });
  const searches: string[] = [];
  const open = new Map(RUNS.map((key) => [key, `Run ${key}`]));
  const created: string[] = [];
  const source = { ...tracker, createTicket: async (input: Parameters<NonNullable<TicketSource["createTicket"]>>[0]) => { created.push(input.title); const filed = await tracker.createTicket(input); open.set(filed.key, input.title); return filed; },
    search: async (text: string, options?: SearchOptions) => { if (options?.closed !== true) searches.push(text); return options?.closed === true ? [] : open.keys().map((key) => present(tracker.ticketOf(key), "the tracker ticket under the key")).toArray(); }, ...over } as unknown as TicketSource;
  const clock = { ms: T0 };
  const queue = { value: { entries: RUNS.map((key) => ({ ticket: { key }, phase: "finished", repos: ["atomaut"] }) as unknown as Entry), max: 1, paused: false } as Queue };
  const settings = { stateDir: stateDirectory, filing: { afterHours: 6, dailyCap }, writer: { run: "{request} {dir}", model: "sonnet", effort: "medium" } };
  const said: string[] = [];
  const context = { source, store: { get: () => queue.value, set: (next: Queue) => { queue.value = next; } }, settings, now: () => clock.ms, wake: { run: () => {} }, codeHost: {}, hook: { bin: join(stateDirectory, "src", "bin.ts") } } as unknown as PoolContext;
  const pathOf = (run: string, file: string): string => {
    const directory = ticketDirectory(settings as never, run);
    mkdirSync(directory, { recursive: true });
    return join(directory, file);
  };
  const write = (path: string, content: unknown, at = clock.ms): void => {
    writeFileSync(path, JSON.stringify(content));
    utimesSync(path, at / 1000, at / 1000);
  };
  const call = (method: string, path: string, body: unknown = {}) => {
    const [pathname, query = ""] = path.split("?", 2);
    return filingsRoute({ stateDir: stateDirectory, now: () => clock.ms }, { method, path: pathname, body, query: new URLSearchParams(query) }) as [number, FilingsView];
  };
  return { stateDir: stateDirectory, tracker, searches, created, said, settings, queue,
    seed: (key: string, title: string): void => { tracker.seed(fakeTicket(key, { team: "A11", title })); open.set(key, title); },
    found: (run: string, findings: unknown, at?: number): void => write(pathOf(run, FOUND_FILE), findings, at), request: (run: string, requests: readonly string[]): void => write(pathOf(run, WRITER_REQUEST_FILE), requests.map((request) => ({ request }))),
    pass: () => syncBoardFiling(context, (line) => { said.push(line); }), advance: (ms: number): void => { clock.ms += ms; }, leave: (): void => { queue.value = { ...queue.value, entries: [] }; },
    held: () => loadHeld(stateDirectory), heldTitles: () => loadHeld(stateDirectory).map(({ title }) => title), ledger: () => loadLedger(stateDirectory), call, list: (state: string) => call("GET", `/api/filings?state=${state}`)[1].groups };
}

const idOf = (run: string, title: string): string => `found:${run}:${findingHash(title)}`;
const byPair = (left: string[], right: string[]): number => compareCodeUnits(String(left), String(right));

/**
 * Run `pass` while the folder `directory` cannot be entered, and leave the folder as it was.
 * @param pass the board's pass
 * @param directory the folder that is shut for the pass
 */
async function passWhileShut(pass: RunPass, directory: string): Promise<void> {
  try {
    chmodSync(directory, 0o000);
    await pass();
  } finally {
    chmodSync(directory, 0o755);
  }
}

test("HEY-265: under a cap of 2 a mixed backlog drains by severity, then age, day after day, until none is held", async () => {
  const board = boardOf(2);
  board.found("A11-1", [finding("write down the restart command", { severity: "docs" }), finding("tidy the queue helpers", { severity: "follow-up" })], T0 - 5 * DAY);
  board.found("A11-2", [finding("a timer never fires", { severity: "defect" }), finding("nobody marked this")], T0 - DAY);
  board.found("A11-3", [finding("the upload reports success on a 500", { severity: "silent-failure" })], T0 - 2 * DAY);
  await board.pass();
  assert.deepEqual(board.created, ["the upload reports success on a 500", "a timer never fires"]);
  assert.deepEqual(board.heldTitles(), ["nobody marked this", "tidy the queue helpers", "write down the restart command"], "what is filed next is listed first");
  await board.pass();
  assert.equal(board.created.length, 2, "the cap still holds the day");
  board.advance(DAY);
  board.found("A11-3", [finding("the upload reports success on a 500", { severity: "silent-failure" }), finding("the pager drops a page", { severity: "defect" })]);
  await board.pass();
  assert.deepEqual(board.created.slice(2), ["the pager drops a page", "nobody marked this"], "a new defect goes ahead of older work");
  board.advance(DAY);
  await board.pass();
  assert.deepEqual(board.created.slice(4), ["tidy the queue helpers", "write down the restart command"]);
  assert.deepEqual(board.held(), []);
});

test("HEY-265: a finding held before ages were kept gets the age of its run's file, and keeps the age it has", async () => {
  const board = boardOf(0);
  board.found("A11-1", [finding(LEAK)], T0 - 4 * DAY);
  saveHeld(board.stateDir, [{ id: idOf("A11-1", LEAK), title: LEAK, runKey: "A11-1", why: "cap", escalation: null, since: null }]);
  await board.pass();
  assert.deepEqual(board.held().map(({ since }) => since), [T0 - 4 * DAY]);
  board.found("A11-1", [finding(LEAK)], T0);
  await board.pass();
  assert.deepEqual(board.held().map(({ since }) => since), [T0 - 4 * DAY], "the file written again does not make it new");
});

test("HEY-265: a held finding whose run left the queue is still filed, and one that run never had held is not looked for", async () => {
  const board = boardOf(0);
  board.found("A11-1", [finding(LEAK)]);
  await board.pass();
  board.leave();
  await board.pass();
  assert.deepEqual(board.heldTitles(), [LEAK]);
  board.found("A11-1", [finding(LEAK), finding("a late addition")]);
  board.settings.filing.dailyCap = 5;
  await board.pass();
  assert.deepEqual(board.created, [LEAK]);
});

test("HEY-265: findings of one defect are one ticket that names each finder, each recorded under it", async () => {
  const board = boardOf(1);
  board.found("A11-1", [finding(SWEEP_FOUND)], T0 - DAY);
  board.found("A11-2", [finding(SWEEP_TICKET, { severity: "defect" })]);
  await board.pass();
  assert.deepEqual(board.created, [SWEEP_FOUND]);
  assert.match(board.tracker.ticketOf("FAKE-1")?.description ?? "", /Also found as "fix\(sweep\): .*" by A11-2's worker/);
  assert.equal(board.ledger().filed[idOf("A11-2", SWEEP_TICKET)].key, "FAKE-1");
  assert.equal(board.ledger().perDay[utcDay(T0)], 1);
  assert.deepEqual(board.held(), []);
});

test("HEY-265: a reworded duplicate of an open ticket files nothing while the cap is full: its run is related, its text is one comment, and it leaves the list", async () => {
  const board = boardOf(0);
  board.seed("A11-50", SWEEP_TICKET);
  board.found("A11-1", [finding(SWEEP_FOUND, { severity: "defect" })]);
  await board.pass();
  await board.pass();
  assert.deepEqual(board.created, []);
  assert.deepEqual(board.held(), []);
  assert.deepEqual(board.tracker.relations, [{ key: "A11-1", other: "A11-50", kind: "related" }]);
  assert.equal(board.tracker.comments.length, 1);
  assert.match(board.tracker.comments[0].text, /what, where, evidence\n\nSeverity: defect\n\nFound by A11-1's worker/);
  assert.equal(board.ledger().perDay[utcDay(T0)] ?? 0, 0);
});

test("HEY-265: a comment the tracker refuses leaves the finding held, and it is joined later with the run related once", async () => {
  let isFails = true;
  const board = boardOf(5, { comment: async (key: string, body: string) => { if (isFails) throw new Error("503"); return board.tracker.comment(key, body); } });
  board.seed("A11-50", SWEEP_TICKET);
  board.found("A11-1", [finding(SWEEP_FOUND)]);
  await board.pass();
  assert.deepEqual(board.held().map(({ why }) => why), ["retry"]);
  board.leave();
  isFails = false;
  board.advance(QUIET_MS + 1);
  await board.pass();
  assert.deepEqual([board.held().length, board.created.length, board.tracker.comments.length, board.tracker.relations.length], [0, 0, 1, 1]);
});

test("HEY-265: a tracker that takes no comments joins no finding by likeness, and files it", async () => {
  const board = boardOf(5, { comment: undefined });
  board.seed("A11-50", SWEEP_TICKET);
  board.found("A11-1", [finding(SWEEP_FOUND)]);
  await board.pass();
  assert.deepEqual(board.created, [SWEEP_FOUND]);
});

test("HEY-265: a search that fails loses nothing: the finding is held, and filed once the tracker answers", async () => {
  let isFails = true;
  const board = boardOf(5, { search: async () => { if (isFails) throw new Error("503"); return []; } });
  board.found("A11-1", [finding(LEAK)]);
  await board.pass();
  assert.deepEqual([board.created.length, board.heldTitles()], [0, [LEAK]]);
  board.leave();
  isFails = false;
  await board.pass();
  assert.deepEqual([board.created, board.held()], [[LEAK], []]);
});

test("HEY-265: a finding the tracker refuses to file stays held while it is left alone, and is filed after its run has gone", async () => {
  let isRefuses = true;
  const board = boardOf(5, { createTicket: async (input) => { if (isRefuses) throw new Error("no"); return board.tracker.createTicket(input); } });
  board.found("A11-1", [finding(LEAK)]);
  await board.pass();
  board.leave();
  await board.pass();
  assert.deepEqual(board.held().map(({ title, why }) => [title, why]), [[LEAK, "retry"]]);
  isRefuses = false;
  board.advance(QUIET_MS + 1);
  await board.pass();
  assert.equal(board.tracker.ticketOf("FAKE-1")?.title, LEAK);
  assert.deepEqual(board.held(), []);
});

test("HEY-265: a held group is compared when it is first held and then once a day, at most 10 a pass", async () => {
  const board = boardOf(0);
  board.queue.value = { ...board.queue.value, entries: Array.from({ length: 12 }, (_, index) => ({ ticket: { key: `B-${index}` }, phase: "finished", repos: [] }) as unknown as Entry) };
  const words = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf", "hotel", "india", "juliet", "kilo", "lima"];
  for (const [index, word] of words.entries()) board.found(`B-${index}`, [finding(word)]);
  await board.pass();
  assert.equal(board.searches.length, 10);
  await board.pass();
  assert.deepEqual(board.searches.toSorted(compareCodeUnits), words, "the two not compared yet come next, and none twice");
  await board.pass();
  assert.equal(board.searches.length, 12);
  board.advance(DAY);
  await board.pass();
  assert.equal(board.searches.length, 22);
});

test("HEY-265: the escalation rule is unchanged: a defect of an escalation item's area, with a ticket like it and room under the cap, waits for a person", async () => {
  const board = boardOf(5);
  board.seed("A11-50", SWEEP_TICKET);
  board.found("A11-1", [finding(SWEEP_FOUND, { severity: "defect", escalation: "access" })]);
  await board.pass();
  board.leave();
  board.advance(3 * DAY);
  await board.pass();
  assert.deepEqual(board.held().map(({ why, escalation }) => [why, escalation]), [["escalation", "access"]]);
  assert.deepEqual([board.created, board.tracker.relations, board.tracker.comments, board.searches], [[], [], [], []]);
  assert.equal(board.call("POST", "/api/filings/release", { id: idOf("A11-1", SWEEP_FOUND) })[0], 200);
  await board.pass();
  assert.deepEqual(board.created, [SWEEP_FOUND], "a person's release files it, whatever ticket is like it");
});

test("HEY-265: a finding whose step has happened is dropped, listed under dismissed with the reason, and never filed", async () => {
  const board = boardOf(0);
  const pull = "https://github.com/hey-proxie/atomaut/pull/7";
  board.found("A11-1", [finding("tell the docs page about the flag", { step: { after: pull, needs: "merged" } })]);
  await board.pass();
  assert.equal(board.held().length, 1, "not merged yet");
  board.queue.value = { ...board.queue.value, runLog: { "A11-2": [{ kind: "merged", url: pull, at: T0 }] } };
  board.settings.filing.dailyCap = 5;
  await board.pass();
  await board.pass();
  assert.deepEqual([board.held(), board.created], [[], []]);
  assert.deepEqual(board.list("dismissed").map(({ title, reason }) => [title, reason]), [["tell the docs page about the flag", "the board: hey-proxie/atomaut #7 is merged"]]);
});

test("HEY-265: released requests wait their turn for the ticket writer, listed as waiting for it and not as released, and each is queued as it finishes, after the run has gone too", async () => {
  const board = boardOf(0);
  board.request("A11-1", ["one", "two", "three"]);
  board.request("A11-2", ["four", "five"]);
  await board.pass();
  const ids = board.held().map(({ id }) => id);
  assert.equal(board.call("POST", "/api/filings/release", { ids })[0], 200);
  await board.pass();
  assert.equal(board.queue.value.writers?.length, 3);
  assert.deepEqual(board.list("held").map(({ title, why }) => [title, why]), [["four", "writer"], ["five", "writer"]]);
  assert.deepEqual(board.list("released").map(({ title }) => title), ["one", "two", "three"]);
  board.leave();
  await board.pass();
  assert.equal(board.list("held").length, 2, "still waiting, pass after pass");
  board.queue.value = { ...board.queue.value, writers: board.queue.value.writers?.map((run) => ({ ...run, phase: "finished" as const })) };
  await board.pass();
  assert.deepEqual(board.queue.value.writers?.slice(3).map(({ request }) => request.split("\n", 1)[0]), ["four", "five"]);
  assert.ok(Object.hasOwn(board.ledger().filed, writerRequestId("A11-2", "four")));
  assert.deepEqual([board.list("held"), board.list("released").length], [[], 5]);
});

test("HEY-265: a request that waits for the ticket writer can still be dismissed", async () => {
  const board = boardOf(5);
  board.request("A11-1", ["one", "two", "three"]);
  board.request("A11-2", ["four"]);
  await board.pass();
  const [waiting] = board.list("held");
  assert.equal(waiting.why, "writer");
  board.call("POST", "/api/filings/release", { id: waiting.id });
  assert.equal(board.call("POST", "/api/filings/dismiss", { id: waiting.id, reason: "no longer wanted" })[0], 200);
  await board.pass();
  assert.deepEqual(board.list("held"), []);
});

test("HEY-265: an entry written twice in a run's file is one filing and one request", async () => {
  const board = boardOf(5, { search: async () => [] });
  board.found("A11-1", [finding("Fix login"), finding("Fix login")]);
  board.request("A11-1", ["one", "one"]);
  await board.pass();
  assert.deepEqual([board.created, board.queue.value.writers?.length], [["Fix login"], 1]);
});

const TWO_ALIKE = ["Board page shows a wrong count for merged pulls", "Board page shows a wrong age for merged runs"];

test("HEY-265: two findings of one worker are two tickets, however alike their titles", async () => {
  const board = boardOf(5);
  board.found("A11-1", TWO_ALIKE.map((title) => finding(title)));
  await board.pass();
  assert.deepEqual(board.created, TWO_ALIKE);
  assert.deepEqual(board.tracker.comments, []);
});

test("HEY-644: a worker's finding read in a later pass is filed beside the ticket an earlier pass filed for its like-titled first", async () => {
  const board = boardOf(5);
  const findings = TWO_ALIKE.map((title) => finding(title));
  board.found("A11-1", findings.slice(0, 1));
  await board.pass();
  board.advance(HOUR);
  board.found("A11-1", findings);
  await board.pass();
  assert.deepEqual(board.created, TWO_ALIKE);
  assert.deepEqual(board.tracker.comments, []);
});

test("HEY-265: a finding that a person released while the board dropped it is filed, and is not listed as dropped", async () => {
  const board = boardOf(5);
  const title = "tell the docs page about the flag";
  const pull = "https://github.com/hey-proxie/atomaut/pull/7";
  board.settings.filing.dailyCap = 0;
  board.found("A11-1", [finding(title, { step: { after: pull, needs: "merged" } })]);
  await board.pass();
  const heldThen = board.held();
  board.queue.value = { ...board.queue.value, runLog: { "A11-2": [{ kind: "merged", url: pull, at: T0 }] } };
  await board.pass();
  saveHeld(board.stateDir, heldThen);
  assert.equal(board.call("POST", "/api/filings/release", { id: idOf("A11-1", title) })[0], 200, "the route still saw it held");
  assert.deepEqual(board.list("dismissed"), []);
  await board.pass();
  assert.deepEqual(board.created, [title]);
});

test("HEY-628: a finding at the place of one an earlier pass filed is not filed, however its title is worded", async () => {
  const description = 'In `src/sweep/page.ts` the step "skips the first element" reads `src/sweep/index.ts`.';
  const board = boardOf(5);
  board.found("A11-1", [finding("the sidebar leaks a listener on every navigation", { description })]);
  await board.pass();
  const [filed] = board.created.map((_, index) => `FAKE-${index + 1}`);
  const written = present(board.tracker.ticketOf(filed), "the ticket the first pass filed");
  board.seed(filed, written.title);
  board.tracker.seed(written);
  board.found("A11-2", [finding("uploads answer success on a failure", { description })]);
  await board.pass();
  await board.pass();
  assert.deepEqual(board.created, ["the sidebar leaks a listener on every navigation"]);
  assert.deepEqual(board.tracker.comments.map(({ key }) => key), [filed]);
  assert.equal(board.ledger().filed[idOf("A11-2", "uploads answer success on a failure")].key, filed);
  assert.deepEqual(board.tracker.relations.filter(({ key, other }) => [key, other].includes("A11-2")), [{ key: "A11-2", other: filed, kind: "related" }]);
});

const PLACE_TEXT = 'In `src/sweep/page.ts` the step "skips the first element" reads `src/sweep/index.ts`.';
const PLACE = { files: ["src/sweep/page.ts", "src/sweep/index.ts"], names: ["skips the first element"], paths: [] };

test("HEY-628: two workers' findings at one place are one ticket in the pass that reads both, however their titles are worded", async () => {
  const board = boardOf(5);
  board.found("A11-1", [finding("the sidebar leaks a listener on every navigation", { description: PLACE_TEXT })]);
  board.found("A11-2", [finding("uploads answer success on a failure", { description: PLACE_TEXT })]);
  await board.pass();
  assert.equal(board.created.length, 1);
  assert.equal(new Set(["A11-1", "A11-2"].flatMap((run) => Object.entries(board.ledger().filed).filter(([id]) => id.startsWith(`found:${run}:`)).map(([, { key }]) => key))).size, 1);
});

testEach("HEY-628: a held finding keeps the place it names, whatever holds it", [
  { name: "the day's cap", cap: 0, marks: {}, over: {} },
  { name: "an escalation item", cap: 5, marks: { escalation: "access" }, over: {} },
  { name: "one page only", cap: 5, marks: { single: "page" }, over: {} },
  { name: "a tracker that refused it, and the rest after that", cap: 5, marks: {}, over: { createTicket: async () => { throw new Error("503"); } } },
], async ({ cap, marks, over }) => {
  const board = boardOf(cap, over as Partial<TicketSource>);
  board.found("A11-1", [finding(LEAK, { description: PLACE_TEXT, ...marks })]);
  await board.pass();
  assert.deepEqual(board.held().map(({ place }) => place), [PLACE]);
  await board.pass();
  assert.deepEqual(board.held().map(({ place }) => place), [PLACE]);
});

test("HEY-265: a comment that was posted though the tracker reported a failure is not posted again", async () => {
  const board = boardOf(5, { comment: async (key: string, body: string) => { await board.tracker.comment(key, body); throw new Error("timed out"); } });
  board.seed("A11-50", SWEEP_TICKET);
  board.found("A11-1", [finding(SWEEP_FOUND)]);
  await board.pass();
  assert.equal(board.held().length, 1);
  board.advance(QUIET_MS + 1);
  await board.pass();
  assert.deepEqual([board.tracker.comments.length, board.held().length], [1, 0]);
});

test("HEY-265: a file that cannot be read for one pass loses nothing of a run that left the queue, and keeps a person's finding a person's", async () => {
  const board = boardOf(0);
  board.found("A11-1", [finding(LEAK), finding("rotate the key", { escalation: "access" })]);
  await board.pass();
  board.leave();
  await passWhileShut(board.pass, ticketDirectory(board.settings as never, "A11-1"));
  assert.deepEqual(board.held().map(({ title, why }) => [title, why]).toSorted(byPair), [["rotate the key", "escalation"], [LEAK, "cap"]].toSorted(byPair));
  board.settings.filing.dailyCap = 5;
  await board.pass();
  assert.deepEqual(board.created, [LEAK]);
});

test("HEY-265: a released request is listed as waiting while the tracker is full or no writer is named, and is listed before what the cap holds", async () => {
  const board = boardOf(0);
  board.request("A11-1", ["one"]);
  board.found("A11-2", [finding(LEAK, { severity: "defect" })]);
  await board.pass();
  board.call("POST", "/api/filings/release", { id: writerRequestId("A11-1", "one") });
  saveUpkeep(board.stateDir, { countedAt: null, active: 249, limit: 250, archivedAt: null });
  await board.pass();
  assert.deepEqual([board.list("held").map(({ title }) => title), board.list("released")], [["one", LEAK], []]);
  saveUpkeep(board.stateDir, NO_UPKEEP);
  const { writer } = board.settings;
  (board.settings as WriterSlot).writer = null;
  await board.pass();
  assert.deepEqual(board.list("held").filter(({ title }) => title === "one").map(({ why }) => why), ["writer"]);
  board.settings.writer = writer;
  await board.pass();
  assert.deepEqual([board.queue.value.writers?.length, board.heldTitles().includes(LEAK)], [1, true]);
});

test("HEY-293: at 234 of 250 the 6 most severe of 8 findings are filed and 2 held for the tracker's limit, which an archived ticket makes room under for one more", async () => {
  const board = limitedBoard(234, 250);
  await board.pass();
  assert.deepEqual(board.created.toSorted(compareCodeUnits), EIGHT.slice(0, 6).map(([title]) => title).toSorted(compareCodeUnits));
  assert.deepEqual(board.held().map(({ title, why }) => [title, why]), [["tidy queue helpers", "tracker-full"], ["restart command undocumented", "tracker-full"]]);
  assert.equal(loadUpkeep(board.stateDir).active, 240, "each filing is counted at once");
  await board.pass();
  assert.equal(board.created.length, 6, "at 240 none is filed");
  changeUpkeep(board.stateDir, (record) => ({ ...record, active: 239 }));
  await board.pass();
  assert.deepEqual(board.created.slice(6), ["tidy queue helpers"]);
});

test("HEY-293: the reserve is a share of the limit, so a limit of 100 stops agents at 96", async () => {
  const board = limitedBoard(94, 100);
  await board.pass();
  assert.equal(board.created.length, 2);
  assert.equal(loadUpkeep(board.stateDir).active, 96);
});

test("HEY-293: a tracker with no limit holds nothing for room", async () => {
  const board = limitedBoard(9000, null);
  await board.pass();
  assert.deepEqual([board.created.length, board.held()], [8, []]);
});

test("HEY-293: a tracker never counted holds nothing for room", async () => {
  const board = boardOf(10);
  for (const [index, run] of RUNS.entries()) board.found(run, EIGHT.slice(index * 3, index * 3 + 3).map(([title]) => finding(title)));
  await board.pass();
  assert.deepEqual([board.created.length, board.held()], [8, []]);
});
