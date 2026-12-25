// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the routes read and write files in a temporary directory; the pass runs on an in-memory board and tracker
/**
 * HEY-327: `POST /api/filings/dismiss` takes any listed detector item by its id, and the filing pass never files it
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import { type BoardSignal, type BoardSignalKind, setSignals } from "../board-signals/store.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { TicketSource } from "../ticket-source/source.ts";
import { saveHeld } from "./held.ts";
import { detectorId, EMPTY_LEDGER, loadLedger, saveLedger, withFiled } from "./ledger.ts";
import { loadMarks, NO_MARKS, saveMarks, withMerged } from "./marks.ts";
import { filingsRoute } from "./route.ts";
import type { FilingsView } from "./route.types.ts";
import { syncBoardFiling } from "./sweep.ts";
import type { ActionReply } from "./listed-detectors.types.ts";

const NOW = Date.UTC(2026, 11, 23, 9);
const PULL = "https://github.com/example/app/pull/";

const signal = (kind: BoardSignalKind, target: string): BoardSignal => ({ kind, key: null, target, reason: `about ${target}`, since: NOW - 1000, act: "a person looks" });
const idOf = ({ kind, target }: BoardSignal): string => detectorId(kind, target!);

const FOUR: readonly BoardSignal[] = [
  signal("round-not-done", `${PULL}2603 decisions 2026-12-22T23:40:04.383Z`),
  signal("stalled", `${PULL}5`),
  signal("ticketless-pull", `${PULL}6`),
  signal("workflow-not-starting", "example/app:.github/workflows/ci.yml"),
];

/** A board that lists `signals`, and a call of its routes. */
function boardOf(signals: readonly BoardSignal[] = FOUR) {
  const stateDirectory = temporaryDirectory("listed-detectors-");
  setSignals(stateDirectory, "stalls", signals);
  const call = (action: string, body: unknown): [number, ActionReply] =>
    filingsRoute({ stateDir: stateDirectory, now: () => NOW }, { method: "POST", path: `/api/filings/${action}`, body }) as [number, ActionReply];
  const dismiss = (body: Readonly<Record<string, unknown>>) => call("dismiss", { reason: "it needs nothing", ...body });
  return { stateDir: stateDirectory, call, dismiss, marks: () => loadMarks(stateDirectory) };
}

testEach("HEY-327: a listed item of each filed kind is dismissed by its id and listed under dismissed with the reason",
  FOUR.map((item) => ({ name: item.kind, item })), ({ item }) => {
    const board = boardOf();
    assert.equal(board.dismiss({ id: idOf(item) })[0], 200);
    const [, view] = filingsRoute({ stateDir: board.stateDir, now: () => NOW }, { method: "GET", path: "/api/filings", query: new URLSearchParams("state=dismissed") }) as [number, FilingsView];
    assert.deepEqual(view.groups.map(({ id, reason }) => ({ id, reason })), [{ id: idOf(item), reason: "it needs nothing" }]);
  });

testEach("HEY-327: a dismissed item of each filed kind is not filed by a later pass, and one left alone is",
  FOUR.map((item) => ({ name: item.kind, item })), async ({ item }) => {
    const left = signal("stalled", `${PULL}99`);
    const board = boardOf([item, left]);
    const tracker = createFakeTracker([fakeTicket("A11-8", { team: "A11", title: "A run" })]);
    tracker.setFiling({ teams: ["A11"], labels: { A11: ["Ticket mode"] } });
    let now = NOW;
    const context = { source: tracker as unknown as TicketSource, store: { get: () => ({ entries: [] }) }, settings: { stateDir: board.stateDir, filing: { afterHours: 6, dailyCap: 10 } }, now: () => now } as unknown as PoolContext;
    await syncBoardFiling(context, () => {});
    assert.equal(board.dismiss({ id: idOf(item) })[0], 200);
    now += 7 * 60 * 60 * 1000;
    await syncBoardFiling(context, () => {});
    assert.deepEqual(Object.keys(loadLedger(board.stateDir).filed), [idOf(left)]);
  });

test("HEY-327: two dropped rounds with similar titles are dismissed one at a time", () => {
  const rounds = [7, 8].map((number) => signal("round-not-done", `${PULL}${number} feedback 2026-12-22T19:00:00.000Z`));
  const board = boardOf(rounds);
  const [, answer] = board.dismiss({ id: idOf(rounds[0]) });
  assert.equal(answer.group.members.length, 1);
  assert.deepEqual(Object.keys(board.marks().dismissed), [idOf(rounds[0])]);
});

test("HEY-327: an item the board already holds is dismissed once, by the held filing", () => {
  const item = FOUR[1];
  const board = boardOf();
  saveHeld(board.stateDir, [{ id: idOf(item), title: "held title", runKey: null, why: "cap", escalation: null, since: NOW }]);
  const [status, answer] = board.dismiss({ id: idOf(item).slice(0, 30) });
  assert.deepEqual([status, answer.groups?.map(({ title }) => title)], [200, ["held title"]]);
});

test("HEY-327: release and merge refuse a detector item that is not held", () => {
  const board = boardOf();
  assert.equal(board.call("release", { id: idOf(FOUR[0]) })[0], 404);
  assert.equal(board.call("merge", { ids: [idOf(FOUR[0]), idOf(FOUR[1])], into: "HEY-1" })[0], 404);
  assert.deepEqual(board.marks(), NO_MARKS);
});

test("HEY-327: an id that nothing lists is refused with where to find one", () => {
  assert.deepEqual(boardOf().dismiss({ id: "stalled:nothing" }), [404, { error: "stalled:nothing is not a held filing or a listed detector item: filings and needs_attention list them" }]);
});

const FIVE = signal("stalled", `${PULL}5`);
const FIFTY = signal("stalled", `${PULL}50`);

testEach("HEY-327: a settled item that is still listed is refused by name, and never read as the start of another's id", [
  { name: "dismissed", settle: (directory: string) => saveMarks(directory, { ...NO_MARKS, dismissed: { [idOf(FIVE)]: { at: 1, reason: "r" } } }), words: /is dismissed already/ },
  { name: "merged", settle: (directory: string) => saveMarks(directory, withMerged(NO_MARKS, [idOf(FIVE)], "HEY-9")), words: /is merged into HEY-9 already/ },
  { name: "filed", settle: (directory: string) => saveLedger(directory, withFiled(EMPTY_LEDGER, idOf(FIVE), { key: "HEY-10", now: NOW, counted: true })), words: /is filed already, as HEY-10/ },
], ({ settle, words }) => {
  const board = boardOf([FIVE, FIFTY]);
  settle(board.stateDir);
  const [status, answer] = board.dismiss({ id: idOf(FIVE) });
  assert.equal(status, 404);
  assert.match(answer.error!, words);
  assert.ok(!Object.hasOwn(board.marks().dismissed, idOf(FIFTY)));
});

testEach("HEY-327: an id that stops inside another item's number names nothing", [
  { name: "a listed item", held: false },
  { name: "a held item", held: true },
], ({ held }) => {
  const board = boardOf([FIFTY]);
  if (held) saveHeld(board.stateDir, [{ id: idOf(FIFTY), title: "held", runKey: null, why: "cap", escalation: null, since: NOW }]);
  assert.equal(board.dismiss({ id: idOf(FIVE) })[0], 404);
  assert.deepEqual(board.marks(), NO_MARKS);
  assert.equal(board.dismiss({ id: idOf(FIFTY).slice(0, -3) })[0], 200, "a prefix that ends between parts still names it");
});

test("HEY-327: listed items do not change which held findings are dismissed together", () => {
  const listed = Array.from({ length: 10 }, (_, index) => signal("stalled", `${PULL}${100 + index} golf hotel india juliet kilo lima mike november oscar papa`));
  const board = boardOf(listed);
  const shared = "alpha bravo charlie delta echo foxtrot";
  const held = ["golf hotel india juliet kilo", "lima mike november oscar papa"].map((own, index) =>
    ({ id: `found:A-${index}:${"a".repeat(64)}`, title: `${shared} ${own}`, runKey: `A-${index}`, why: "cap" as const, escalation: null, since: NOW }));
  saveHeld(board.stateDir, held);
  const [, view] = filingsRoute({ stateDir: board.stateDir, now: () => NOW }, { method: "GET", path: "/api/filings" }) as [number, FilingsView];
  assert.deepEqual(view.groups.map(({ members }) => members.length), [1, 1], "they are two groups as listed");
  board.dismiss({ id: held[0].id });
  assert.deepEqual(Object.keys(board.marks().dismissed), [held[0].id]);
});
