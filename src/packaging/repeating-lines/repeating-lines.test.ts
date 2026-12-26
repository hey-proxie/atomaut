// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every journal and row read here is an injected seam; nothing imported reaches the real `gh` or `journalctl`
/**
 * `packages/agent-org/src/ticks/repeating-lines.ts` and its wiring in `work-gate.ts`, #2848: A LOG LINE THAT REPEATS ABOUT A FAULT IS A DEFECT,
 * AND THE GATE NOW COUNTS THEM.
 *
 * THE POSITIVE CONTROL IS THE TWO LINES THE ROW WAS FILED ABOUT -- `NOT RELEASED decline of N ...` and `UNDELIVERED claim release not done --
 * decline of N ...`, 944 and 935 times in 24 hours of the real journal. Every "is NOT offered" below (K-1 ticks, an allowlisted line, a line that
 * stopped) is only worth anything because those two ARE offered, through the same entry, in the same file.
 *
 * THE THRESHOLD IS WRITTEN OUT AS 30 AND 29 HERE, NEVER AS `REPEAT_TICKS` AND `REPEAT_TICKS - 1`: a test built from the constant moves with it, so
 * raising K by one would leave it green. The literal is what makes the row's mutation (K + 1, K - 1) go red.
 *
 * The gate run as a process is `repeating-lines.e2e.test.ts`; nothing here starts a program.
 *
 * The busy seat's wait cycles from 2 to 14 minutes, under the 15-minute bound, and the normaliser makes those copies one line.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { REPEAT_TICKS, normaliseLine, parseTicks, parseAllowlist, loadAllowlist, repeatingLines, repeatingLineOrders,
  repeatingLinesTick } from "../../ticks/repeating-lines.ts";
import { refusalReport } from "../../wake/merge-queue-wait.ts";
import { CAUSES, JUDGMENT_CAUSES, START_CAUSES } from "../../failures/cause-declaration.ts";
import { AGED_BACKLOG_MS, agedBacklogOrders } from "../../work-gate/causes/rows-backlog.ts";
import { decide } from "../../work-gate/tick/tick-decisions-and-flags.ts";
import { readPromotableRows } from "../../work-gate/reads.ts";
import { journal, NOT_RELEASED, run, UNDELIVERED } from "./repeating-lines.test.support.ts";
import { connectionOfSelected, readsRowsByLabel, selectedFieldsOf } from "../row-state/rows-by-label-fixtures.ts";

const HOUR_MS = 3_600_000;

const ticksOf = (perTick: string[][]) => parseTicks(journal(perTick));
const OWN_ALLOW = [{ pattern: /^SHELVED row #N: /, reason: "expected" }];
const groups = (n: number) => repeatingLines({ ticks: ticksOf(run(n, (i) => [NOT_RELEASED(i)])) });
const banner = (i: number) => [`atomaut v0.17.${i < 15 ? 1 : 2} (051edcc71f622bb3c2b4bbed3055fd4add32ed59)`, `atomaut v0.17.${i < 15 ? 1 : 2}`];
const operational = (i: number) => [`github-status: operational (call ${100 + i} ms).`];

test("#2848 THE POSITIVE CONTROL: the two measured lines, repeating 30 ticks with a different number each tick, are BOTH offered", () => {
  const ticks = ticksOf(run(30, (i) => [NOT_RELEASED(2600 + i), UNDELIVERED(2600 + i)]));
  const [group] = repeatingLines({ ticks, allow: loadAllowlist() });
  assert.deepEqual(group.lines, [NOT_RELEASED(2629), UNDELIVERED(2629)], "both lines, as the newest tick wrote them, in the order it wrote them");
  const orders = repeatingLineOrders(repeatingLines({ ticks, allow: loadAllowlist() }));
  assert.equal(orders.length, 1, "one fault, written as two lines that started together: ONE order, not two");
  assert.match(orders[0].prompt, /NOT RELEASED decline of #2629/);
  assert.match(orders[0].prompt, /UNDELIVERED claim release not done/);
});

test("#2848: the threshold is 30 consecutive ticks, about an hour at the 2-minute tick", () => {
  assert.equal(REPEAT_TICKS, 30);
});

test("#2848: a line repeated K=30 consecutive ticks is offered ONCE with its count and first-seen time; 29 is not", () => {
  const at30 = repeatingLines({ ticks: ticksOf(run(30, () => ["a fault line"])) });
  assert.equal(at30.length, 1);
  assert.equal(at30[0].count, 30);
  assert.equal(at30[0].since, "2026-10-01T00:00:00+01:00", "first-seen is the START of the run's first tick");
  assert.equal(at30[0].atLeast, true, "the run reaches the edge of the read, so the count is a floor");
  const orders = repeatingLineOrders(at30);
  assert.equal(orders.length, 1);
  assert.match(orders[0].prompt, /AT LEAST 30 CONSECUTIVE TICKS/);
  assert.match(orders[0].prompt, /first seen 2026-10-01T00:00:00\+01:00/);
  const ticks29 = ticksOf(run(29, () => ["a fault line"]));
  assert.deepEqual(repeatingLines({ ticks: ticks29 }), [], "K-1 is the weather, not a fault");
});

test("#2848: a run that began INSIDE the read has an exact count and is not marked 'at least'", () => {
  const ticks = ticksOf([...run(5, () => ["unrelated"]), ...run(31, () => ["a fault line", "unrelated"])]);
  const [group] = repeatingLines({ ticks, allow: [{ pattern: /^unrelated$/, reason: "x" }] });
  assert.deepEqual([group.count, group.atLeast, group.since], [31, false, "2026-10-01T00:10:00+01:00"]);
});

test("#2848: an ALLOWLISTED line is never offered, however long it repeats -- and the same line unlisted IS", () => {
  const perTick = run(200, (i) => [`SHELVED row #${i}: blocked by #${i + 1} -- declared on the row, and it clears itself`]);
  assert.deepEqual(repeatingLines({ ticks: ticksOf(perTick), allow: OWN_ALLOW }), []);
  assert.equal(repeatingLines({ ticks: ticksOf(perTick), allow: [] }).length, 1, "the control: without the entry it is a repeating line");
  assert.deepEqual(repeatingLines({ ticks: ticksOf(perTick), allow: loadAllowlist() }), [], "and the SHIPPED allowlist carries the row's own example");
});

test("#2848: a line that STOPS and restarts resets its count -- 29 ticks, one without it, then 29 more is not 58", () => {
  const withLine = ["a fault line"];
  const perTick = [...run(29, () => withLine), [], ...run(29, () => withLine)];
  assert.deepEqual(repeatingLines({ ticks: ticksOf(perTick) }), []);
  const long = [...run(29, () => withLine), [], ...run(30, () => withLine)];
  const [group] = repeatingLines({ ticks: ticksOf(long) });
  assert.deepEqual([group.count, group.atLeast], [30, false], "counted from the restart, and the gap proves the run began inside the read");
});

test("#2848: a line that stopped BEFORE the newest tick is not offered -- a repetition is something still happening", () => {
  const ticks = ticksOf([...run(40, () => ["a fault line"]), []]);
  assert.deepEqual(repeatingLines({ ticks }), []);
});

test("#2848: a NUMERIC or TIMESTAMP difference between two copies does not make them two lines (the normaliser the measurement used)", () => {
  assert.equal(normaliseLine(NOT_RELEASED(2623)), normaliseLine(NOT_RELEASED(2624)));
  assert.equal(normaliseLine("at 2026-10-01T06:50:37.123Z the row 7 failed"), normaliseLine("at 2026-09-30T01:02:03+01:00 the row 99 failed"));
  assert.equal(normaliseLine("primary checkout detached at origin/main (b264df33e16942447911ad499bac3bfa1eaf1964)"),
    normaliseLine("primary checkout detached at origin/main (a52bfdd9f0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5)"), "a commit sha is one line too");
  assert.notEqual(normaliseLine("defaced the row"), normaliseLine("N the row"), "an English word made of hex letters is not a sha");
  assert.notEqual(normaliseLine(NOT_RELEASED(1)), normaliseLine(UNDELIVERED(1)), "two different lines stay two");
  const [group] = repeatingLines({ ticks: ticksOf(run(30, (i) => [`order ${i} had nowhere to go at 2026-10-01T0${i % 10}:00:00Z`])) });
  assert.equal(group.count, 30, "thirty different spellings of one line are one run of thirty");
});

test("#2848: the offer names `orchestrator`, quotes the line, and its key does NOT move with the count", () => {
  const [early] = repeatingLineOrders(groups(30));
  const [later] = repeatingLineOrders(groups(300));
  assert.equal(early.session, "orchestrator");
  assert.equal(early.cause, "repeating-log-line");
  assert.match(early.prompt, /NOT RELEASED decline of #29 as worker-29/);
  assert.match(early.causeKey, /^orchestrator\/repeating-log-line\/[0-9a-f]{10}$/);
  assert.equal(early.causeKey, later.causeKey, "a key that moved with the count would re-ask every two minutes instead of once per window");
});

test("#2848: several faults are several orders, each carrying the others, capped at five", () => {
  const perTick = run(40, (i) => ["fault A", ...(i >= 1 ? ["fault B"] : []), ...(i >= 2 ? ["fault C"] : []), ...(i >= 3 ? ["fault D"] : [])]);
  const orders = repeatingLineOrders(repeatingLines({ ticks: ticksOf(perTick) }));
  assert.equal(orders.length, 4);
  assert.match(orders[0].prompt, /ALSO REPEATING \(3\): "fault B"; "fault C"; "fault D"/);
  const many = run(60, (i) => Array.from({ length: 8 }, (_, f) => (i >= f ? `fault ${"ABCDEFGH"[f]}` : "")).filter(Boolean));
  const capped = repeatingLineOrders(repeatingLines({ ticks: ticksOf(many) }));
  assert.equal(capped.length, 5, "a cap on the report");
});

test("#2848: the NEWEST tick is dropped when it has not finished -- the gate runs inside it, and a half-written tick must not break a run", () => {
  const perTick = run(31, () => ["a fault line"]);
  const running = parseTicks(journal([...perTick, ["only the first lines of this tick so far"]], { lastFinished: false }));
  assert.equal(running.length, 31, "the unfinished tick is not counted");
  assert.equal(repeatingLines({ ticks: running })[0].count, 31, "and its absence of the line does not reset the run");
});

test("#2848: systemd's own lines and the detector's OWN output are never lines; a detector must not count its report", () => {
  const ticks = ticksOf(run(40, () => ["repeating-lines: >=40 ticks since X: a fault line", "a fault line"]));
  assert.deepEqual(repeatingLines({ ticks }).map((g) => g.lines), [["a fault line"]]);
  assert.ok(ticks[0].lines.keys().every((line) => !/Starting|Finished/.test(line)), "the start and finish markers are not lines");
});

test("#2848: the SHIPPED allowlist loads, every entry has a reason, and it names the row's own SHELVED example", () => {
  const allow = loadAllowlist();
  assert.ok(allow.length >= 4, "a count that is not zero: the positive control for the emptiness below");
  assert.ok(allow.every((a) => a.reason.length > 40), "a reason is a sentence, not a word");
  assert.ok(allow.some((a) => a.pattern.test(normaliseLine("SHELVED row #2705: blocked by #2701 -- declared on the row, and it clears itself"))));
  for (const fault of [NOT_RELEASED(1), UNDELIVERED(1), "2 order(s) had nowhere to go. A derived cause is NOT in the ledger"]) {
    assert.ok(allow.every((a) => !a.pattern.test(normaliseLine(fault))), `${fault.slice(0, 40)} must not be allowlisted`);
  }
});

test("#3497: the tick's version banner repeating 30 ticks is NOT offered, in both forms and across a release; the banner's FAULT forms still are", () => {
  const allow = loadAllowlist();
  const bannerTicks = ticksOf(run(30, banner));
  assert.equal(repeatingLines({ ticks: bannerTicks, allow: [] }).length, 1, "POSITIVE CONTROL: unlisted, the same 30 ticks ARE offered");
  assert.deepEqual(repeatingLines({ ticks: bannerTicks, allow }), [], "listed, they are not");
  for (const fault of ["atomaut (version unreadable: boom)", "atomaut (at no release tag: 9f8e7d6)"]) {
    const ticks = ticksOf(run(30, () => [fault]));
    assert.equal(repeatingLines({ ticks, allow }).length, 1, `${fault} still offered`);
  }
});

test("a11ign/a11ign#3723: the gate's `github-status: operational` reading repeating 30 ticks is NOT offered, whatever the call cost; its UNKNOWN and INCIDENT forms still are", () => {
  const allow = loadAllowlist();
  const operationalTicks = ticksOf(run(30, operational));
  assert.equal(repeatingLines({ ticks: operationalTicks, allow: [] }).length, 1, "POSITIVE CONTROL: unlisted, the same 30 ticks ARE offered");
  assert.deepEqual(repeatingLines({ ticks: operationalTicks, allow }), [], "listed, they are not");
  for (const fault of ["github-status: UNKNOWN (status page unreadable; 40 ms) -- nothing is held, the gate reads as it always did.", "GITHUB INCIDENT: Actions degraded (call 90 ms); holding 1 runner-start order(s) #12."]) {
    const ticks = ticksOf(run(30, () => [fault]));
    assert.equal(repeatingLines({ ticks, allow }).length, 1, `${fault.slice(0, 30)} still offered`);
  }
});

/**
 * The stderr lines `finishTick` writes for these refusals at this wait, which is what the journal carries.
 *
 * @param refused the keys of the refused orders
 * @param waitMinutes how long each of them has waited, in minutes
 */
const refusalLines = (refused: string[], waitMinutes: number) => {
  const report = refusalReport(refused, (keys) => new Map(keys.map((k) => [k, waitMinutes * 60_000])));
  return [...report.deferred.map((line) => `DEFERRED ${line}`), ...report.undelivered.map((line) => `UNDELIVERED ${line}`), ...(report.summary === null ? [] : [report.summary.trim()])];
};
const BUSY_CEO = `handoff/ceo/07ed9f53: "ceo" is working`;
const NOT_STARTED = `reviewer-agent-org-16/pr-review-due/pr-16/0a1b2c3d: herdr refused to start "reviewer-agent-org-16" (the workspace it opened was closed)`;

test("#3029: 30 ticks of a busy seat WAITING ITS TURN produce no repeating group, while the SAME 30 ticks of a refused-to-start order still do", () => {
  const allow = loadAllowlist();
  const busy = ticksOf(run(30, (i) => refusalLines([BUSY_CEO], 2 * (1 + (i % 7)))));
  assert.equal([...(busy.at(-1)?.lines.values() ?? [])].filter((line) => line.startsWith("DEFERRED ")).length, 1, "the control: the lines are there, and the detector reads them");
  assert.deepEqual(repeatingLines({ ticks: busy, allow }), [], "waiting its turn is the queue working as designed");
  const stuck = repeatingLines({ ticks: ticksOf(run(30, (i) => refusalLines([NOT_STARTED], 2 * i))), allow });
  assert.equal(stuck.length, 1, "POSITIVE CONTROL: a dead end repeating 30 ticks is still a repeating group");
  assert.ok(stuck[0].lines.some((line) => /^\d+ order\(s\) had nowhere to go\./.test(line)), "and the summary line is in it");
});

test("#3029: a busy seat that stays busy PAST THE LIMIT is a fault again -- its UNDELIVERED line and the summary are not allowlisted", () => {
  const allow = loadAllowlist();
  const groups = repeatingLines({ ticks: ticksOf(run(30, (i) => refusalLines([BUSY_CEO], 16 + 2 * i))), allow });
  assert.equal(groups.length, 1);
  assert.ok(groups[0].lines.some((line) => line.startsWith("UNDELIVERED handoff/ceo/")), groups[0].lines.join(" | "));
  assert.ok(allow.some((a) => a.pattern.test(normaliseLine(`DEFERRED ${BUSY_CEO} (waiting 12 min; retried next tick)`))), "the DEFERRED line IS the allowlisted one");
  assert.ok(allow.every((a) => !a.pattern.test(normaliseLine(`UNDELIVERED ${BUSY_CEO} (deferred 16 min, over the 15-minute limit for a seat mid-turn)`))));
});

test("#2848: an allowlist entry with NO REASON, or no pattern, is refused at load: an exemption nobody explained is a silence", () => {
  assert.throws(() => parseAllowlist({ allow: [{ pattern: "^x" }] }), /no `reason`/);
  assert.throws(() => parseAllowlist({ allow: [{ pattern: "^x", reason: "  " }] }), /no `reason`/);
  assert.throws(() => parseAllowlist({ allow: [{ reason: "why" }] }), /no `pattern`/);
  assert.throws(() => parseAllowlist({}), /must be an array/);
  assert.equal(parseAllowlist({ allow: [{ pattern: "^x", reason: "because" }] }).length, 1, "the control: a complete entry loads");
});

test("#2848: the tick reads the unit's journal, says each group on stderr, returns the orders, and says nothing when quiet", () => {
  const said: string[] = [];
  const asked: string[][] = [];
  const run30 = journal(run(31, (i) => [NOT_RELEASED(i), UNDELIVERED(i)]));
  const orders = repeatingLinesTick({ run: (arguments_) => { asked.push(arguments_); return run30; }, log: (line) => { said.push(line); } });
  assert.equal(orders.length, 1);
  assert.deepEqual(asked[0].slice(0, 3), ["--user", "-u", "a11ign-work-tick"]);
  assert.equal(said.length, 1);
  assert.match(said[0], /^repeating-lines: >=31 ticks since 2026-10-01T00:00:00\+01:00: NOT RELEASED decline of #30/);

  const quiet: string[] = [];
  assert.deepEqual(repeatingLinesTick({ run: () => journal(run(5, () => ["x"])), log: (line) => { quiet.push(line); } }), []);
  assert.deepEqual(quiet, []);
});

test("#2848: a journal that cannot be read is SAID and yields no order -- and the line it says is not itself counted as a repetition", () => {
  const said: string[] = [];
  const orders = repeatingLinesTick({ run: () => { throw new Error("journalctl: not found\nstack"); }, log: (line) => { said.push(line); } });
  assert.deepEqual(orders, []);
  assert.match(said[0], /^repeating-lines: could not run \(journalctl: not found\) -- no order this tick\./);
  const ticks = ticksOf(run(40, () => [said[0].trim()]));
  assert.deepEqual(repeatingLines({ ticks }), [], "its own failure line, repeated for ever, is excluded in code");
});

test("#2848: both causes are declared as JUDGMENT causes and neither is a START cause", () => {
  for (const cause of ["repeating-log-line", "backlog-aged-unpromoted"]) {
    assertJudgmentCause(cause);
  }
});

function assertJudgmentCause(cause: string): void {
  assert.ok(CAUSES.includes(cause), `${cause} is declared`);
  assert.ok(JUDGMENT_CAUSES.includes(cause), `${cause} is re-asked on the judgment window, not every tick`);
  assert.ok(!START_CAUSES.includes(cause), `${cause} starts no work, so a drain does not withhold it`);
}

const NOW = Date.parse("2026-10-01T12:00:00Z");
const backlogRow = (number: number, ageHours: number, extra: object = {}) =>
  ({ number, title: `row ${number}`, createdAt: new Date(NOW - ageHours * HOUR_MS).toISOString(), labels: [{ name: "backlog" }, { name: "lane:any" }], ...extra });

test("#2848: a promotable backlog row older than 24 h is offered to `product-manager`; one at 23 h is not", () => {
  assert.equal(AGED_BACKLOG_MS, 24 * HOUR_MS);
  const orders = agedBacklogOrders([backlogRow(2701, 25), backlogRow(2702, 23)], NOW);
  assert.deepEqual(orders.map((o) => [o.session, o.cause, o.subject]), [["product-manager", "backlog-aged-unpromoted", "row-2701"]]);
  assert.match(orders[0].prompt, /#2701 \(row 2701\) HAS BEEN IN BACKLOG 25h WITH NO PROMOTION DECISION/);
  assert.equal(orders[0].causeKey, "product-manager/backlog-aged-unpromoted/row-2701");
});

test("#2848: aged rows are oldest first, each carries the others, and a row with no readable date is not guessed at", () => {
  const orders = agedBacklogOrders([backlogRow(1, 30), backlogRow(2, 90), { number: 3, labels: [{ name: "backlog" }] }, backlogRow(4, 50)], NOW);
  assert.deepEqual(orders.map((o) => o.subject), ["row-2", "row-4", "row-1"]);
  assert.match(orders[0].prompt, /ALSO AGED \(2\): .*#4.*; .*#1/);
  assert.deepEqual(agedBacklogOrders([], NOW), []);
});

test("#2848: `decide` carries the aged question, `readPromotableRows` asks for the date it needs, and a row WITH a declared wait is never aged", () => {
  const aged = backlogRow(2701, 40);
  const waiting = backlogRow(2702, 40, { body: "Not-before: 2099-01-01" });
  const asked: string[][] = [];
  const read = readPromotableRows((arguments_) => (asked.push(arguments_), connectionOfSelected([aged, waiting], arguments_)));
  assert.deepEqual(read?.map((r) => r.number), [2701], "the row waiting on a date is not promotable stock, so it is not aged either");
  assert.equal(asked.length, 1, "one read, and it is the backlog label's");
  assert.deepEqual(readsRowsByLabel(asked[0]), { label: "backlog", state: "OPEN" });
  assert.ok(!asked[0].includes("--search"), "and not a search");
  assert.ok(selectedFieldsOf(asked[0])?.includes("createdAt"), `the by-label connection's selection names \`createdAt\`, the date the aging needs (${JSON.stringify(selectedFieldsOf(asked[0]))})`);
  const decided = decide({ prs: [], readyRows: [], promotableRows: read ?? [] });
  assert.deepEqual(decided.filter((o) => o.cause === "backlog-aged-unpromoted").map((o) => o.subject), ["row-2701"]);
});
