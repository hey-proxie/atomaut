// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a fake tracker and a temporary state directory; no host file is read and nothing is sent
/**
 * HEY-160: the filing pass acts on a person's marks: release files past the cap, dismiss files nothing, merge files one ticket, and a finding whose group-mate is filed is related, not filed again
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { loadSignals } from "../board-signals/store.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { TicketSource } from "../ticket-source/source.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { saveUpkeep } from "../tracker-upkeep/state.ts";
import { FOUND_FILE, findingHash } from "./found.ts";
import { loadHeld } from "./held.ts";
import { REAL_HELD } from "./held-titles.test.support.ts";
import { loadLedger, utcDay } from "./ledger.ts";
import { marksPath } from "./marks.ts";
import { filingsRoute } from "./route.ts";
import { syncBoardFiling } from "./sweep.ts";
import type { RouteAnswer } from "./sweep-marks.test.types.ts";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.UTC(2026, 11, 17, 8);
const finding = (title: string, over: Record<string, unknown> = {}) => ({ title, description: `${title}: what, where, evidence`, existing: null, escalation: null, ...over });
const titleOf = (runKey: string, part: string): string => REAL_HELD.find((entry) => entry.runKey === runKey && entry.title.includes(part))!.title;
/** Three of the four findings of the agents host's pnpm 12, as the workers wrote them. */
const PNPM_A = titleOf("HEY-110", "installed-layout");
const PNPM_B = titleOf("HEY-128", "pnpm 12");
const PNPM_C = titleOf("HEY-130", "pnpm is 12");
const OTHER = "the voice helper macOS build has never completed";

const idOf = (run: string, title: string): string => `found:${run}:${findingHash(title)}`;

/** A board of the runs `runs` over a fake tracker with A11-8, A11-9 and A11-10, whose daily cap is `dailyCap` (changed by `settings.filing.dailyCap`). */
function boardOf(runs: readonly string[], dailyCap: number) {
  const stateDirectory = temporaryDirectory("sweep-marks-");
  const tracker = createFakeTracker([fakeTicket("A11-8", { team: "A11", title: "A run" }), fakeTicket("A11-9", { team: "A11", title: "Another run" }), fakeTicket("A11-10", { team: "A11", title: "A third run" })]);
  tracker.setFiling({ teams: ["A11"], labels: { A11: ["Ticket mode"] } });
  const clock = { ms: T0 };
  const entries = runs.map((key) => ({ ticket: { key }, phase: "finished" }) as unknown as Entry);
  const settings = { stateDir: stateDirectory, filing: { afterHours: 6, dailyCap } };
  const said: string[] = [];
  const context = { source: tracker as unknown as TicketSource, store: { get: () => ({ entries }) }, settings, now: () => clock.ms } as unknown as PoolContext;
  const found = (run: string, findings: unknown): void => {
    mkdirSync(ticketDirectory(settings as never, run), { recursive: true });
    writeFileSync(join(ticketDirectory(settings as never, run), FOUND_FILE), JSON.stringify(findings));
  };
  const route = (path: string, body: unknown) => filingsRoute({ stateDir: stateDirectory, now: () => clock.ms }, { method: "POST", path, body }) as [number, RouteAnswer];
  return { stateDir: stateDirectory, tracker, settings, said, found, route, idOf, pass: () => syncBoardFiling(context, (line) => { said.push(line); }), advance: (ms: number): void => { clock.ms += ms; }, now: () => clock.ms,
    held: () => loadHeld(stateDirectory), signals: () => loadSignals(stateDirectory).filter(({ kind }) => kind === "filing-held"), ledger: () => loadLedger(stateDirectory), filed: () => Array.from({ length: 12 }, (_, index) => tracker.ticketOf(`FAKE-${index + 1}`)).flatMap((ticket) => (ticket === undefined ? [] : [ticket])) };
}

test("HEY-160: a held finding is written as data, with its title, run, why and escalation item, beside its signal", async () => {
  const board = boardOf(["A11-9"], 0);
  board.found("A11-9", [finding(PNPM_A), finding("rotate the deploy key", { escalation: "access" })]);
  await board.pass();
  assert.deepEqual(board.held().map(({ id, title, runKey, why, escalation }) => ({ id, title, runKey, why, escalation })), [
    { id: board.idOf("A11-9", PNPM_A), title: PNPM_A, runKey: "A11-9", why: "cap", escalation: null },
    { id: board.idOf("A11-9", "rotate the deploy key"), title: "rotate the deploy key", runKey: "A11-9", why: "escalation", escalation: "access" },
  ]);
  assert.equal(board.signals().length, 2, "the signals are as they were");
});

test("HEY-160: a held finding is held for the tracker being full, whatever the cap", async () => {
  const board = boardOf(["A11-9"], 10);
  saveUpkeep(board.stateDir, { countedAt: null, active: 249, limit: 250, archivedAt: null });
  board.found("A11-9", [finding(PNPM_A)]);
  await board.pass();
  assert.deepEqual(board.held().map(({ why }) => why), ["tracker-full"]);
});

test("HEY-160: a released finding is filed past the daily cap and counted in the day's total, and the finding the cap held stays held", async () => {
  const board = boardOf(["A11-9"], 1);
  board.found("A11-9", [finding(PNPM_A), finding(OTHER), finding("a third defect nobody else has found")]);
  await board.pass();
  assert.deepEqual(board.held().map(({ title }) => title), [OTHER, "a third defect nobody else has found"]);
  const [status, answer] = board.route("/api/filings/release", { id: board.idOf("A11-9", OTHER) });
  assert.equal(status, 200, answer.error);
  await board.pass();
  assert.deepEqual(board.filed().map(({ title }) => title), [PNPM_A, OTHER]);
  assert.equal(board.ledger().perDay[utcDay(board.now())], 2, "the release lets one through today and the cap still counts it");
  assert.deepEqual(board.signals().map(({ reason }) => reason.includes("a third defect")), [true], "the unreleased one is still held");
});

test("HEY-160: a released finding is still held while the tracker is full, because the tracker would refuse it", async () => {
  const board = boardOf(["A11-9"], 0);
  board.found("A11-9", [finding(OTHER)]);
  await board.pass();
  board.route("/api/filings/release", { id: board.idOf("A11-9", OTHER) });
  saveUpkeep(board.stateDir, { countedAt: null, active: 249, limit: 250, archivedAt: null });
  await board.pass();
  assert.deepEqual(board.filed(), []);
  assert.equal(board.signals().length, 1);
});

test("HEY-160: a released finding of an escalation item's area is filed, since releasing it is the person's yes; unreleased it is held", async () => {
  const board = boardOf(["A11-9"], 10);
  board.found("A11-9", [finding("rotate the deploy key", { escalation: "access" })]);
  await board.pass();
  assert.deepEqual(board.filed(), []);
  board.route("/api/filings/release", { id: board.idOf("A11-9", "rotate the deploy key") });
  await board.pass();
  assert.deepEqual(board.filed().map(({ title }) => title), ["rotate the deploy key"]);
  assert.deepEqual(board.signals(), []);
});

test("HEY-160: a dismissed finding is neither filed nor held, on this day or a later one, and its entry is kept to be listed", async () => {
  const board = boardOf(["A11-9"], 0);
  board.found("A11-9", [finding(OTHER)]);
  await board.pass();
  board.route("/api/filings/dismiss", { id: board.idOf("A11-9", OTHER), reason: "the build is not ours" });
  board.settings.filing.dailyCap = 10;
  await board.pass();
  board.advance(DAY);
  await board.pass();
  assert.deepEqual(board.filed(), []);
  assert.deepEqual(board.signals(), []);
  assert.deepEqual(board.held().map(({ id, title }) => ({ id, title })), [{ id: board.idOf("A11-9", OTHER), title: OTHER }], "a dismissed filing is still listed by its title");
});

test("HEY-160: a merge into one of the ids files it once, past the cap, with a line for each of the others, and records them with the same key", async () => {
  const board = boardOf(["A11-9", "A11-10"], 0);
  board.found("A11-9", [finding(PNPM_A)]);
  board.found("A11-10", [finding(OTHER)]);
  await board.pass();
  const [one, two] = [board.idOf("A11-9", PNPM_A), board.idOf("A11-10", OTHER)];
  const [status, answer] = board.route("/api/filings/merge", { ids: [one, two], into: one });
  assert.equal(status, 200, answer.error);
  await board.pass();
  const [filed] = board.filed();
  assert.equal(board.filed().length, 1);
  assert.match(filed.description ?? "", new RegExp(`\n\nAlso found as "${OTHER}" by A11-10's worker\n\n## Decisions`));
  assert.deepEqual([one, two].map((id) => board.ledger().filed[id].key), [filed.key, filed.key]);
  assert.equal(board.ledger().perDay[utcDay(board.now())], 1, "one ticket is one filing against the cap");
  assert.deepEqual(board.tracker.relations.map(({ key, other }) => `${key} ${other}`).toSorted(compareCodeUnits), [`A11-10 ${filed.key}`, `${filed.key} A11-9`]);
  await board.pass();
  assert.equal(board.filed().length, 1, "a later pass files nothing more");
});

test("HEY-160: a merge into a ticket's key files nothing, records each with that key and relates each run's ticket to it", async () => {
  const board = boardOf(["A11-9", "A11-10"], 10);
  board.settings.filing.dailyCap = 0;
  board.found("A11-9", [finding(PNPM_A)]);
  board.found("A11-10", [finding(OTHER)]);
  await board.pass();
  const ids = [board.idOf("A11-9", PNPM_A), board.idOf("A11-10", OTHER)];
  assert.equal(board.route("/api/filings/merge", { ids, into: "A11-8" })[0], 200);
  board.settings.filing.dailyCap = 10;
  await board.pass();
  assert.deepEqual(board.filed(), []);
  assert.deepEqual(ids.map((id) => board.ledger().filed[id].key), ["A11-8", "A11-8"]);
  assert.equal(board.ledger().perDay[utcDay(board.now())] ?? 0, 0, "nothing was filed, so nothing is counted");
  assert.deepEqual(board.tracker.relations.map(({ key, other }) => `${key} ${other}`).toSorted(compareCodeUnits), ["A11-10 A11-8", "A11-9 A11-8"]);
  assert.deepEqual(board.signals(), []);
});

test("HEY-160: a finding whose group-mate is already filed is related to that ticket and not filed, on a later day, with no person asked", async () => {
  const board = boardOf(["A11-9", "A11-10", "A11-8"], 0);
  const fillers = REAL_HELD.filter(({ why, title }) => why === "cap" && !/pnpm/.test(title)).slice(0, 3).map(({ title }) => title);
  board.found("A11-9", [finding(PNPM_A), finding(fillers[0]), finding(fillers[1])]);
  board.found("A11-10", [finding(PNPM_B), finding(fillers[2])]);
  board.found("A11-8", [finding(PNPM_C)]);
  await board.pass();
  assert.equal(board.held().length, 6);
  board.advance(DAY);
  board.settings.filing.dailyCap = 1;
  await board.pass();
  assert.deepEqual(board.filed().map(({ title }) => title), [PNPM_A], "four workers' one defect is one ticket");
  const key = board.filed()[0].key;
  assert.deepEqual(board.tracker.relations.map(({ key: from, other }) => `${from} ${other}`).toSorted(compareCodeUnits), [`A11-10 ${key}`, `A11-8 ${key}`, `${key} A11-9`]);
  assert.deepEqual([[PNPM_B, "A11-10"], [PNPM_C, "A11-8"]].map(([title, run]) => board.ledger().filed[board.idOf(run, title)].key), [key, key]);
  assert.deepEqual(board.signals().length, 3, "the three findings that are not the same defect are still held by the cap");
});

test("HEY-160: findings that do not group are each filed", async () => {
  const board = boardOf(["A11-9", "A11-10"], 10);
  board.found("A11-9", [finding(PNPM_A)]);
  board.found("A11-10", [finding(OTHER)]);
  await board.pass();
  board.settings.filing.dailyCap = 0;
  assert.deepEqual(board.filed().map(({ title }) => title), [PNPM_A, OTHER]);
});

test("HEY-160: a marks file that cannot be read stops the pass, and files nothing a person may have dismissed", async () => {
  const board = boardOf(["A11-9"], 10);
  writeFileSync(marksPath(board.stateDir), "{ not json");
  board.found("A11-9", [finding(OTHER)]);
  await board.pass();
  assert.deepEqual(board.filed(), []);
  assert.match(board.said.join("\n"), /board filing: the pass failed: /);
  assert.equal(readFileSync(marksPath(board.stateDir), "utf8"), "{ not json", "the pass leaves the marks as they were");
});
