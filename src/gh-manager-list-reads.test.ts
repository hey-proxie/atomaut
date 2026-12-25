// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the wrapper is RUN here against a stub `gh-real` the test writes (`A11Y_GH_REAL`); no real `gh` starts and nothing reaches the network or any account's config.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectoryForFile } from "./lib/tmp-fixture.ts";
import { parseLedger } from "./gh-ledger/parse-ledger.ts";
import { recordPoolAlarms, sessionAlarms } from "./gh-ledger/pool-alarms.ts";
import { RESET } from "./gh-manager-list-reads.test.support.ts";

const NOW = Date.parse("2026-10-15T20:10:00Z");

const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString().replace(/\.\d{3}Z$/, "Z");

/**
 * A priced line of one session: the cost the response carried, and the session's id in the session column (nine columns).
 * @param options the call's minutes, cost and session
 * @param options.minutesAgo how many minutes before NOW the call was made
 * @param options.points the cost the response carried
 * @param options.session the session's id, or `-` for a line with none
 * @param options.caller the command that made the call
 */
const spent = ({ minutesAgo, points, session = "s-manager", caller = "node /x/src/work-gate.ts" }: { minutesAgo: number; points: number; session?: string; caller?: string; }) =>
  [at(minutesAgo), "a11ign-ai-leads", "graphql", points, 0, "pr list", "w6", caller, session].join("\t");

/**
 * A priced line by the counter alone: no cost, the pool's counter after the call (twelve columns).
 * @param minutesAgo how many minutes before NOW the call was made
 * @param used the pool's counter after the call
 * @param session the session's id
 */
const counted = (minutesAgo: number, used: number, session = "s-manager") =>
  [at(minutesAgo), "a11ign-ai-leads", "graphql", "", 0, "pr list", "w6", "node /x/src/work-gate.ts", session, "-", String(used), String(RESET)].join("\t");

test("(e) a session that spends over 500 points in ten minutes is named by the alarm, with its callers, and written once an hour", () => {
  const entries = parseLedger([spent({ minutesAgo: 9, points: 200 }), spent({ minutesAgo: 5, points: 200 }), spent({ minutesAgo: 1, points: 201 })].join("\n"));
  const [alarm] = sessionAlarms(entries, { nowMs: NOW });
  assert.equal(alarm.session, "s-manager");
  assert.equal(alarm.used, 601, "every call in the window: 200 + 200 + 201");

  const dir = temporaryDirectoryForFile("gh-session-alarm-");
  const ledger = join(dir, "gh-calls.tsv");
  writeFileSync(ledger, `${[spent({ minutesAgo: 9, points: 200 }), spent({ minutesAgo: 5, points: 200 }), spent({ minutesAgo: 1, points: 201 })].join("\n")}\n`);
  const lines = recordPoolAlarms(ledger, NOW);
  assert.equal(lines.length, 1, "one line: the session, and no pool (601 points is far under the hour's 70%)");
  assert.match(lines[0], /\tincident\t/);
  assert.match(lines[0], /session s-manager spent 601 points in the ten minutes ending/);
  assert.equal(recordPoolAlarms(ledger, NOW + 5 * 60_000).length, 0, "not again within the hour, one per session");
});

test("(e) a session at 500 points or under in any ten minutes is named by nothing", () => {
  const exactly = parseLedger([spent({ minutesAgo: 9, points: 250 }), spent({ minutesAgo: 1, points: 250 })].join("\n"));
  assert.deepEqual(sessionAlarms(exactly, { nowMs: NOW }), [], "500 is not over 500");
  const under = parseLedger([spent({ minutesAgo: 9, points: 200 }), spent({ minutesAgo: 1, points: 200 })].join("\n"));
  assert.deepEqual(sessionAlarms(under, { nowMs: NOW }), []);
  const spread = parseLedger([spent({ minutesAgo: 21, points: 300 }), spent({ minutesAgo: 9, points: 300 })].join("\n"));
  assert.deepEqual(sessionAlarms(spread, { nowMs: NOW }), [], "600 in twelve minutes is not in any ten");
  const unnamed = parseLedger([spent({ minutesAgo: 9, points: 400, session: "-" }), spent({ minutesAgo: 1, points: 400, session: "-" })].join("\n"));
  assert.deepEqual(sessionAlarms(unnamed, { nowMs: NOW }), [], "a line with no session is no session");
  const dir = temporaryDirectoryForFile("gh-session-alarm-under-");
  const ledger = join(dir, "gh-calls.tsv");
  writeFileSync(ledger, `${[spent({ minutesAgo: 9, points: 250 }), spent({ minutesAgo: 1, points: 250 })].join("\n")}\n`);
  assert.deepEqual(recordPoolAlarms(ledger, NOW), [], "a ledger of 500 or fewer points in a window writes no alarm");
});

test("(e) a session priced by the counter alone is counted at its movement, and another session's points are its own", () => {
  const entries = parseLedger([counted(20, 1000), counted(9, 1200), counted(2, 1600), spent({ minutesAgo: 2, points: 300, session: "s-other" })].join("\n"));
  const alarms = sessionAlarms(entries, { nowMs: NOW });
  assert.deepEqual(alarms.map((a) => [a.session, a.used]), [["s-manager", 600]], "600 for the session that moved the counter; the other session's 300 is under 500 and names nothing");
});
