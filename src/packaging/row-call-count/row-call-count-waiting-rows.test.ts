// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: GH_READS -- #3384. Importing anything from `work-gate.ts` reaches `defaultRun`, and this file never lets it run: `rowCallCountSignals` is handed an injected `waitClearedAt` and `readWaitClearedAt` reads a row's history from the fake code host's rows (A11-160, step 6).
/**
 * #3384: THE CALL-COUNT SIGNAL AUDITS A ROW THAT IS ONLY WAITING. #2905's one open item was a word from the chairman, and a standing seat
 * holding it kept working on other things, so the row's count climbed through the whole wait and cost `product-manager` three audits.
 *
 * A row that declares a wait is left out; a row whose wait has been lifted is counted from the lifting. Every case runs a row WITH the
 * wait and the same row WITHOUT it, so a predicate that excludes nothing (or everything) cannot pass.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { FakeRowEvent } from "../../plugins/fakes/checks/code-host-gate.ts";
import { rowCallCountSignals, ROW_CALL_COUNT_SPLIT_THRESHOLD } from "../../work-gate/row-call-count-orders.ts";
import { readWaitClearedAt, rowDeclaresWait } from "../../work-gate/row-call-count-orders.ts";
import { CLAIM_RECORD_MARKER } from "../../claims/claim-labels.ts";
import type { CapturedBody, ClaimedRowWait, LiftedLabel, RestoreConsole } from "./row-call-count-waiting-rows.types.ts";
import { workGateSource } from "../../lib/source-reading/work-gate-source.ts";

const SESSION = "orchestrator";
const CLAIMED_AT = Date.parse("2026-10-03T05:00:00Z");
const OVER = ROW_CALL_COUNT_SPLIT_THRESHOLD + 1;
const MANY = 300;

/**
 * `n` turns of `session`, one a millisecond apart from `from`.
 * @param from the time of the first turn, in milliseconds
 * @param n how many turns to make
 * @param session the session that takes the turns
 */
const turnsFrom = (from: number, n: number, session = SESSION) =>
  Array.from({ length: n }, (_, i) => ({ session, at: from + i })) as any[];

const claimRecord = (row: number, session = SESSION, at = CLAIMED_AT) => ({ number: row, comments: [
  { body: `${CLAIM_RECORD_MARKER}\n**Claim record** -- claimed by \`${session}\`.`, createdAt: new Date(at).toISOString() }] });

/**
 * A claimed row, plus whatever makes it wait.
 * @param number the row's number
 * @param extra the wait to add: labels, a body line, or blocking rows
 * @param extra.labels the labels that make the row wait
 * @param extra.body the row's body, where a Not-before or hold line may sit
 * @param extra.blockedBy the rows that block this one
 */
const claimedRow = (number: number, extra: ClaimedRowWait = {}) => ({
  number, body: extra.body ?? "", blockedBy: extra.blockedBy ?? { nodes: [] },
  labels: ["in-progress", `session:${SESSION}`, ...(extra.labels ?? [])].map((name) => ({ name })),
});

const neverCleared = () => 0;
const read = (row: any) => readWaitClearedAt(row);

afterEach(() => forgetActivation());

/**
 * The fake code host in place, holding row `number`'s history: the labels taken off it, as `{ name, at }`. The command the GitHub plugin sends for it is held beside the operation (`plugins/github/rows/gate-reads.test.ts`).
 * @param number the row whose history is set
 * @param lifted the labels taken off the row, each with the time it was taken off
 */
function historyOf(number: number, ...lifted: LiftedLabel[]) {
  const host = createFakeCodeHost();
  host.rowsWorld.gate.events.set(number, lifted.map(({ name, at }): FakeRowEvent => ({ event: "unlabeled", label: name, actor: "ceo", at })));
  substituteCodeHost(host);
  return host.rowsWorld;
}

/**
 * The row with `wait` is silent at 300 calls; the same row without it signals, at the same count.
 * @param wait the wait the row declares, as claimedRow takes it
 */
function assertWaitSilences(wait: Parameters<typeof claimedRow>[1]) {
  const turns = turnsFrom(CLAIMED_AT + 1, MANY);
  assert.deepEqual(rowCallCountSignals([claimedRow(1, wait)], turns, { claimedComments: [claimRecord(1)], waitClearedAt: neverCleared }), []);
  assert.deepEqual(rowCallCountSignals([claimedRow(1)], turns, { claimedComments: [claimRecord(1)], waitClearedAt: neverCleared }),
    [{ row: 1, session: SESSION, calls: MANY }], "positive control: with no wait the same row signals");
}

test("(1) a claimed row labelled needs:chairman with 300 calls yields no signal; the same row without the label does", () => {
  assertWaitSilences({ labels: ["needs:chairman"] });
});

test("(2) the other waits the gate already reads each silence it too", () => {
  assertWaitSilences({ blockedBy: { nodes: [{ number: 9, state: "OPEN" }] } });
  assertWaitSilences({ body: "Not-before: 2999-01-01" });
  assertWaitSilences({ labels: ["answer:ceo"] });
  assertWaitSilences({ labels: ["parked"] });
  assertWaitSilences({ labels: ["blocked"] });
  assertWaitSilences({ labels: ["hold:chairman"] });
});

test("(2) a wait that has ENDED is no wait: a closed blocker and a past Not-before do not silence", () => {
  const now = Date.now();
  assert.equal(rowDeclaresWait(claimedRow(1, { blockedBy: { nodes: [{ number: 9, state: "CLOSED" }] } }), now), false);
  assert.equal(rowDeclaresWait(claimedRow(1, { body: "Not-before: 2020-01-01" }), now), false);
  assert.equal(rowDeclaresWait(claimedRow(1), now), false);
});

test("(3) a row whose wait CLEARED is counted from the clearing: 300 calls during the wait do not signal, 101 after do", () => {
  const clearedAt = CLAIMED_AT + 10_000;
  const during = turnsFrom(CLAIMED_AT + 1, MANY);
  const after = turnsFrom(clearedAt + 1, OVER);
  const options = { waitClearedAt: () => clearedAt };
  assert.deepEqual(rowCallCountSignals([claimedRow(1)], during, { claimedComments: [claimRecord(1)], ...options }), [],
    "300 calls, every one before the wait cleared");
  assert.deepEqual(rowCallCountSignals([claimedRow(1)], [...during, ...after], { claimedComments: [claimRecord(1)], ...options }),
    [{ row: 1, session: SESSION, calls: OVER }], "101 after the clearing signal, and the 300 before it are not added");
});

/**
 * Runs `body` with console.error captured into `lines`, and puts console.error back even when `body` throws.
 * @param body what to run while console.error is captured
 * @param lines the array the messages are pushed into
 */
function runCollectingErrors(body: CapturedBody, lines: string[]): void {
  const restore = captureConsoleError(lines);
  try {
    body();
  } finally {
    restore();
  }
}

/**
 * Sends console.error's messages into `lines`; returns the function that puts the original back.
 * @param lines the array the messages are pushed into
 */
function captureConsoleError(lines: string[]): RestoreConsole {
  const original = console.error;
  console.error = (m: unknown) => { lines.push(String(m)); };
  return () => { console.error = original; };
}

test("a clearing that cannot be read keeps today's whole window, and says so on stderr", () => {
  const turns = turnsFrom(CLAIMED_AT + 1, MANY);
  assert.deepEqual(rowCallCountSignals([claimedRow(1)], turns, { claimedComments: [claimRecord(1)], waitClearedAt: () => null }),
    [{ row: 1, session: SESSION, calls: MANY }]);
  const lines: string[] = [];
  runCollectingErrors(() => {
    historyOf(7).gate.events.set(7, new Error("HTTP 403"));
    assert.equal(readWaitClearedAt(claimedRow(7)), null);
  }, lines);
  assert.match(lines.join("\n"), /#7.*HTTP 403.*counting from the claim/);
});

test("the clearing is read ONCE, and only for a row over the threshold that declares no wait", () => {
  const asked: number[] = [];
  const options = { waitClearedAt: (row: any) => { asked.push(row.number); return 0; } };
  const rows = [claimedRow(1), claimedRow(2, { labels: ["needs:chairman"] }), claimedRow(3)];
  const comments = [claimRecord(1, "a"), claimRecord(2, "b"), claimRecord(3, "c")];
  const turns = [...turnsFrom(CLAIMED_AT + 1, MANY, "a"), ...turnsFrom(CLAIMED_AT + 1, MANY, "b"), ...turnsFrom(CLAIMED_AT + 1, 5, "c")];
  const rowsOf = rows.map((r, i) => ({ ...r, labels: [{ name: "in-progress" }, { name: `session:${"abc"[i]}` }, ...r.labels.slice(2)] }));
  rowCallCountSignals(rowsOf, turns, { claimedComments: comments, ...options });
  assert.deepEqual(asked, [1], "row 2 waits and row 3 is at 5 calls: neither pays the read");
});

test("a waiting row still ends the window of the same session's EARLIER row when it is claimed later", () => {
  const laterClaim = CLAIMED_AT + 1_000;
  const turns = [...turnsFrom(CLAIMED_AT + 1, OVER), ...turnsFrom(laterClaim + 1, MANY)];
  const rows = [claimedRow(1), claimedRow(2, { labels: ["needs:chairman"] })];
  const comments = [claimRecord(1), claimRecord(2, SESSION, laterClaim)];
  assert.deepEqual(rowCallCountSignals(rows, turns, { claimedComments: comments, waitClearedAt: neverCleared }),
    [{ row: 1, session: SESSION, calls: OVER }], "the 300 calls after row 2 was claimed are not row 1's, though row 2 is left out");
});

test("readWaitClearedAt: the latest lifting of a WAIT label, a passed Not-before, and nothing for other labels", () => {
  historyOf(1, { name: "needs:chairman", at: "2026-10-03T12:00:00Z" }, { name: "parked", at: "2026-10-03T13:00:00Z" }, { name: "epic", at: "2026-10-03T23:00:00Z" });
  assert.equal(readWaitClearedAt(claimedRow(1)), Date.parse("2026-10-03T13:00:00Z"),
    "the later wait label wins and the unlabeled `epic` is not a wait");
  assert.equal(readWaitClearedAt(claimedRow(1, { body: "Not-before: 2026-10-03T14:00:00Z" })), Date.parse("2026-10-03T14:00:00Z"),
    "a Not-before that has passed is the clearing when it is the latest");
  historyOf(1, { name: "epic", at: "2026-10-03T23:00:00Z" });
  assert.equal(readWaitClearedAt(claimedRow(1)), 0, "no wait ever lifted: 0, not null");
});

test("an EXPIRED Fleet-hold-until is a clearing too: calls made during the hold are not charged to the row (reviewer, #133)", () => {
  const holdEnds = Date.parse("2026-10-03T12:00:00Z");
  const body = "Fleet-hold-until: 2026-10-03T12:00:00Z";
  const now = Date.parse("2026-10-04T00:00:00Z");
  historyOf(1);
  assert.equal(read(claimedRow(1, { body })), holdEnds, "a hold that has passed is dated by its own instant");
  assert.equal(read(claimedRow(1)), 0, "no hold, no clearing");
  const during = turnsFrom(CLAIMED_AT + 1, OVER);
  assert.deepEqual(rowCallCountSignals([claimedRow(1, { body })], during, { claimedComments: [claimRecord(1)], now, waitClearedAt: read }), [],
    "101 turns, every one inside the hold");
  assert.deepEqual(rowCallCountSignals([claimedRow(1)], during, { claimedComments: [claimRecord(1)], now, waitClearedAt: read }),
    [{ row: 1, session: SESSION, calls: OVER }], "positive control: with no hold the same row signals");
  assert.deepEqual(rowCallCountSignals([claimedRow(1, { body })], [...during, ...turnsFrom(holdEnds + 1, OVER)], { claimedComments: [claimRecord(1)], now, waitClearedAt: read }),
    [{ row: 1, session: SESSION, calls: OVER }], "101 after the hold ended signal");
});

test("the tick's own call passes `readWaitClearedAt`, because the default reads nothing", () => {
  const source = workGateSource();
  assert.match(source, /rowCallCountSignals\(lanes\.allOpen, liveClaudeTurns\(\), \{ claimedComments: lanes\.claimedComments \?\? undefined, waitClearedAt: readWaitClearedAt \}\)/);
  assert.deepEqual(rowCallCountSignals([claimedRow(1)], turnsFrom(CLAIMED_AT + 1, MANY), { claimedComments: [claimRecord(1)] }),
    [{ row: 1, session: SESSION, calls: MANY }], "positive control: called without it, the whole window from the claim counts");
});
