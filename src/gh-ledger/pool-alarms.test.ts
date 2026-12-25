/**
 * no-token: none -- the ledger's text is written here and read back: no `gh` starts and nothing reaches the network or any account's config.
 *
 * (#4898) A pool past 70% of its hour leaves ONE ledger incident naming the callers that spent it.
 */

import { NOW } from "./wrapper-host-fixture.ts";
import { test } from "node:test";
import { parseLedger } from "./parse-ledger.ts";
import assert from "node:assert/strict";
import { poolAlarms, POOL_POINTS, ALARM_FRACTION, alarmLine, recordPoolAlarms } from "./pool-alarms.ts";
import { temporaryDirectoryForFile } from "../lib/temporary-fixture.ts";
import { join } from "node:path";
import { writeFileSync, readFileSync, mkdirSync } from "node:fs";
import { ghQueueTick } from "./queue-tick.ts";
import type { LedgerLineOverrides } from "./pool-alarms.types.ts";

/**
 * One ledger line `minutesAgo` before NOW. A REST call is one point each.
 * @param minutesAgo how long before NOW the line is stamped
 * @param over the fields that replace the defaults of a graphql `pr list` line by the work gate
 */
const ledgerLine = (minutesAgo: number, over: LedgerLineOverrides = {}) => {
  const fields = { account: "a11ign-ai-workers", resource: "graphql", cost: 1 as number | "", status: 0, command: "pr list", caller: "node /x/src/work-gate.ts", ...over };
  const time = new Date(NOW - minutesAgo * 60_000).toISOString().replace(/\.\d{3}Z$/, "Z");
  return [time, fields.account, fields.resource, fields.cost, fields.status, fields.command, "w1", fields.caller, "-"].join("\t");
};
const spent = (points: number, over: Parameters<typeof ledgerLine>[1] = {}, minutesAgo = 10) => ledgerLine(minutesAgo, { ...over, cost: points });

test("#4898: a pool alarms at 70% of its hour and not a point before; the line names the callers that spent it", () => {
  const under = parseLedger([spent(2000, { caller: "node /x/src/work-gate.ts" }), spent(1499, { caller: "node /x/src/work-tick.ts", command: "issue list" })].join("\n"));
  assert.deepEqual(poolAlarms(under, { nowMs: NOW }), [], "3499 of 5000 is one under the line");

  const at = parseLedger([spent(2000, { caller: "node /x/src/work-gate.ts" }), spent(1499, { caller: "node /x/src/work-tick.ts", command: "issue list" }),
    spent(1, { caller: "zsh -c source /home/a/.claude/shell-snapshots/snapshot-zsh-1-x.sh gh pr view" }, 5)].join("\n"));
  const [alarm] = poolAlarms(at, { nowMs: NOW });
  assert.equal(POOL_POINTS * ALARM_FRACTION, 3500, "the line the test names is the row's 70% of 5,000");
  assert.equal(alarm.used, 3500, "exactly the line: 70% is IN");
  assert.deepEqual(alarm.top.map((t) => [t.caller, t.points]), [["work-gate.ts", 2000], ["work-tick.ts", 1499], ["(a session's shell)", 1]]);
  const said = alarmLine(alarm, NOW);
  assert.match(said, /3500\/5000 graphql points \(70%\)/);
  assert.match(said, /top callers: work-gate\.ts \[pr list\] 2000; work-tick\.ts \[issue list\] 1499/);
  const [parsed] = parseLedger(said);
  assert.equal(parsed.resource, "incident", "an incident spends no point and is read back by the ledger's own parser");
  assert.equal(parsed.command, "pool-70pct graphql");
});

test("#4898: the alarm is per identity and per pool, counts only the last hour, and ignores cache hits, incidents and the queue's own lines", () => {
  const entries = parseLedger([
    spent(3600, { account: "a11ign-ai-workers" }),
    spent(3600, { account: "a11ign-ai-leads" }, 61),
    spent(3600, { account: "a11ign-ai-leads", resource: "cache" }),
    spent(3600, { account: "a11ign-ai-leads", resource: "incident" }),
    spent(3600, { account: "a11ign-ai-leads", resource: "queue" }),
    ...Array.from({ length: 3600 }, () => ledgerLine(20, { account: "app:workers", resource: "core", cost: "" })),
  ].join("\n"));
  const alarms = poolAlarms(entries, { nowMs: NOW });
  assert.deepEqual(alarms.map((a) => `${a.account}/${a.resource}/${a.used}`), ["a11ign-ai-workers/graphql/3600", "app:workers/core/3600"]);
});

test("#4898: the incident is written once an hour per pool, to the ledger itself, and again when the hour has passed", () => {
  const directory = temporaryDirectoryForFile("gh-alarm-");
  const ledger = join(directory, "gh-calls.tsv");
  writeFileSync(ledger, `${spent(3600)}\n`);
  assert.equal(recordPoolAlarms(ledger, NOW).length, 1);
  assert.equal(recordPoolAlarms(ledger, NOW + 5 * 60_000).length, 0, "not again within the hour: one alarm per pool, not one per tick");
  const lines = readFileSync(ledger, "utf8").trim().split("\n");
  assert.equal(lines.length, 2);
  assert.match(lines[1], /\tincident\t/);
  assert.equal(recordPoolAlarms(join(directory, "none.tsv"), NOW).length, 0, "no ledger is nothing to alarm on");

  appendLine(ledger, spent(3600, {}, 1), NOW + 61 * 60_000);
  assert.equal(recordPoolAlarms(ledger, NOW + 61 * 60_000).length, 1, "a pool still past the line an hour later alarms again");

  const home = join(directory, "home");
  mkdirSync(join(home, "workers", "gh"), { recursive: true });
  writeFileSync(join(home, "workers", "gh", "gh-calls.tsv"), `${spent(3600)}\n`);
  const said = ghQueueTick({ home, nowMs: NOW });
  assert.equal(said.length, 1);
  assert.match(said[0], /pool alarm in .*workers\/gh: 3600\/5000 graphql points \(72%\)/);
});

/**
 * Appends a spend line at an offset from NOW rather than from the fixture's clock (the line's own time, not its age).
 * @param path the ledger file the line is appended to
 * @param _line not read: the line written is always the same 3600-point spend
 * @param at the moment the line is counted from, one minute after its own stamp
 */
function appendLine(path: string, _line: string, at: number) {
  const time = new Date(at - 60_000).toISOString().replace(/\.\d{3}Z$/, "Z");
  const existing = readFileSync(path, "utf8");
  writeFileSync(path, `${existing}${[time, "a11ign-ai-workers", "graphql", 3600, 0, "pr list", "w1", "node /x/src/work-gate.ts", "-"].join("\t")}\n`);
}
