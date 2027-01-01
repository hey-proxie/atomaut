/**
 * HEY-674: `check_in` says how many findings are held, how many of them are silent failures or defects, and how old the oldest of those is
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../../lib/test-each.ts";
import { findingsBoard, idOf, NOW } from "../../ticket-mode/board-filing/into-ticket/findings-board.test.support.ts";
import { filingsRoute } from "../../ticket-mode/board-filing/route.ts";
import type { FilingsView } from "../../ticket-mode/board-filing/route.types.ts";
import { heldFindingsLine } from "./held-findings.ts";

const HOUR = 60 * 60 * 1000;

const view = (board: ReturnType<typeof findingsBoard>): FilingsView =>
  (filingsRoute({ stateDir: board.stateDir, now: () => NOW }, { method: "GET", path: "/api/filings", body: {}, query: new URLSearchParams("state=held") }) as [number, FilingsView])[1];

const line = (board: ReturnType<typeof findingsBoard>): string[] => heldFindingsLine({ value: view(board), failure: null }, NOW);

test("HEY-674: each finding of a group is counted, and the age is the oldest serious one's; a detector's item is not a finding", () => {
  const board = findingsBoard();
  board.hold({ id: idOf("A11-9", "a"), title: "the timer of the queue never fires", runKey: "A11-9", severity: "defect", since: NOW - 98 * HOUR });
  board.hold({ id: idOf("A11-10", "b"), title: "the timer of the queue never fires", runKey: "A11-10", severity: "silent-failure", since: NOW - 2 * HOUR });
  board.hold({ id: idOf("A11-11", "c"), title: "tidy the helpers", runKey: "A11-11", severity: "follow-up", since: NOW - 500 * HOUR });
  board.hold({ id: "detector:pages:x", title: "a page is slow", runKey: null, severity: "defect", since: NOW - 900 * HOUR });
  assert.deepEqual(view(board).counts, { findings: 3, serious: 2, seriousSince: NOW - 98 * HOUR });
  assert.deepEqual(line(board), ["Held findings: 3, of them 2 silent failures or defects, the oldest 4 d 2 h old"]);
});

testEach("HEY-674: the line", [
  { name: "none serious", severity: "follow-up" as const, said: "Held findings: 1, none of them a silent failure or a defect" },
  { name: "one serious", severity: "defect" as const, said: "Held findings: 1, of them 1 silent failure or defect, the oldest 1 h 0 min old" },
], ({ severity, said }) => {
  const board = findingsBoard();
  board.hold({ id: idOf("A11-9", "a"), title: "a", runKey: "A11-9", severity, since: NOW - HOUR });
  assert.deepEqual(line(board), [said]);
});

test("HEY-674: the line says none held, says a list that was not read, and is left out for a board that gives no counts", () => {
  const board = findingsBoard();
  assert.deepEqual(line(board), ["Held findings: none"]);
  assert.deepEqual(heldFindingsLine({ value: null, failure: "no answer" }, NOW), ["Held findings: not read (no answer)"]);
  const { at, state, groups } = view(board);
  const older = { at, state, groups };
  assert.deepEqual(heldFindingsLine({ value: older, failure: null }, NOW), []);
});
