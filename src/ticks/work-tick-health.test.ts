// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Nothing here reaches the network or a real `gh`.
 * ERASABLE TYPESCRIPT ONLY: node strips the types itself.
 * The live-process test uses the parent pid, since rstest's worker throws when `process.kill(pid, 0)` is asked about its own pid.
 * The phase test takes its finding instant from the real writer's own `phaseAt` stamp, since `phaseMarker` stamps it with the clock.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { forgetActivation } from "../plugins/active.ts";
import { inDir } from "./work-tick-health-fixture.ts";
import { SIGNALS } from "../org-health/thresholds.ts";
import { orgHealthOrders, orgHealthReadings } from "../org-health/fleet-build-readings.ts";
import { tickRecordReading, tickWallReading } from "../org-health/claim-and-tick-readings.ts";
import { tickHealthFooter } from "../trace/trace.ts";
import { ORG_HEALTH_CLASSES } from "../work-gate/org-health-suppression.ts";
import { workGateSource } from "../lib/work-gate-source.ts";
import { TICK_KILLED, TICK_MARKER_FILE, TICK_OVERRAN, TICK_RECORD_FILE, TICK_RECORD_MARKER, TICK_RECORD_TABLE_ROWS, TICK_SLOW_SECONDS, clearOwnMarker,
  isTickOrderDelivered, isSlowTick, killedTickOrders, parseCostLines, percentile, readKilledTick, readMarker, readTickRecordState, recordSlowTick, renderTickRecord,
  slowThresholdSeconds, standingRowFor, tickHealthLine, tickHealthOf, tickRecordOf, tickRecordTargetFrom, tickRecordUnwrittenLine, tickWallIsHigh,
  overranWakesOf, TICK_RECORD_ROW_TITLE, tickRecordRowBody, phaseMarker, writeStartMarker, type CostLine, type RecordIo } from "./work-tick-health.ts";

afterEach(() => forgetActivation());

const COST_PATH = "/state/agent-org/tick-cost.jsonl";
const START = Date.parse("2026-10-04T21:40:04Z");

/**
 * A `tick-cost` line as `work-tick.ts` writes it, with only what the health reading reads.
 * @param wallS the tick's wall time, in seconds
 * @param extra fields that replace the line's own, such as `at`
 */
const costLine = (wallS: number, extra: Record<string, unknown> = {}) => ({
  at: START + wallS * 1000, wallMs: wallS * 1000, prestartMs: null, cpuMs: { self: 4000, children: 21_000 },
  phases: { startup: { wallMs: 900, cpuMs: 800 }, gate: { wallMs: wallS * 800, cpuMs: 15_000 }, wake: { wallMs: 700, cpuMs: 100 } }, ...extra,
});
const NOW = START + 3600_000;

/**
 * A record sink that says what it was asked: `calls` in order, an id for `find`, and a `post` that answers `posted`. `fail` makes the named call throw like a refused `gh`.
 * @param options what the sink answers, and which call it refuses
 * @param options.found the id `find` answers, or `null` for none
 * @param options.posted the id `post` answers, or `null` for none
 * @param options.fail the call that throws like a refused `gh`, or `null` for none
 */
function sink({ found = null, posted = null, fail = null }: { found?: number | null; posted?: number | null; fail?: "find" | "post" | "edit" | null } = {}) {
  const calls: string[] = [];
  const bodies: string[] = [];
  const refuse = (name: "find" | "post" | "edit") => { if (fail === name) throw Object.assign(new Error("gh failed"), { stderr: "gh: HTTP 403: Resource not accessible\nsecond line" }); };
  const io: RecordIo = {
    find: () => { calls.push("find"); refuse("find"); return found; },
    post: (body) => { calls.push("post"); bodies.push(body); refuse("post"); return posted; },
    edit: (id, body) => { calls.push(`edit ${id}`); bodies.push(body); refuse("edit"); },
  };
  return { io, calls, bodies };
}

/**
 * `recordSlowTick` over a temp state file. Returns what it did and said.
 * @param options what the tick is run with
 * @param options.dir the temporary directory that holds the state file
 * @param options.line this tick's own cost line, or `null` for a tick with none
 * @param options.io the record sink, or a refusal to answer with
 * @param options.costLines the lines the cost file holds, which default to the tick's own line
 * @param options.now the tick's clock, `NOW` by default
 */
function recording({ dir, line, io, costLines = line === null ? [] : [line], now = NOW }: { dir: string; line: CostLine | null; io: RecordIo | { refusal: string }; costLines?: CostLine[]; now?: number }) {
  const said: string[] = [];
  const statePath = join(dir, TICK_RECORD_FILE);
  const outcome = recordSlowTick({ line, costText: costLines.map((entry) => JSON.stringify(entry)).join("\n"), now, costPath: COST_PATH, statePath, io, say: (text) => said.push(text) });
  return { outcome, said, state: readTickRecordState(statePath, now), statePath };
}

test("#3567 CONTROL: a 60 s tick is not slow, and neither is one of exactly the limit", () => {
  assert.equal(TICK_SLOW_SECONDS, 180, "the limit is the row's named constant");
  assert.equal(isSlowTick(costLine(60)), false);
  assert.equal(isSlowTick(costLine(TICK_SLOW_SECONDS)), false, "over the limit, not at it");
  assert.equal(isSlowTick(costLine(181)), true);
  assert.equal(isSlowTick(costLine(100, { prestartMs: 90_000 })), true, "ExecStartPre counts toward the wall, because `TimeoutStartSec` counts it");
});

test("agent-org#1208 CONTROL: a fast tick with nothing owed touches nothing: no read, no write, no state file", () => inDir((directory) => {
  const { io, calls } = sink();
  const done = recording({ dir: directory, line: costLine(60), io });
  assert.equal(done.outcome, "not-due");
  assert.deepEqual(calls, []);
  assert.equal(existsSync(done.statePath), false);
}));

test("agent-org#1208: a 181 s tick is ONE write to the standing comment and carries no order (the first one posts it, the next ones EDIT it)", () => inDir((directory) => {
  const first = sink();
  const one = recording({ dir: directory, line: costLine(181), io: first.io });
  assert.equal(one.outcome, "written");
  assert.deepEqual(first.calls, ["find", "post"], "no cached id: look for the comment by its marker once, then post it");
  assert.equal(first.bodies[0].split("\n", 1)[0], TICK_RECORD_MARKER);

  writeFileSync(one.statePath, JSON.stringify({ commentId: 6_100_000_001, unwritten: null }));
  const second = sink();
  const two = recording({ dir: directory, line: costLine(200), io: second.io });
  assert.equal(two.outcome, "written");
  assert.deepEqual(second.calls, ["edit 6100000001"], "an edit in place: no find, no post, so the row does not grow");
  assert.equal(two.state.commentId, 6_100_000_001);
}));

test("agent-org#1208: the body is the 24 h table: marker first, p50/p95 over EVERY tick of the window, the slow ones listed with their longest phase, older ticks left out", () => {
  const old = costLine(500, { at: NOW - 25 * 3600_000 });
  const lines = [60, 70, 80, 90, 190, 250].map((wallS, index) => costLine(wallS, { at: NOW - (index + 1) * 600_000 }));
  const record = tickRecordOf([old, ...lines], { now: NOW });
  assert.equal(record.ticks, 6, "the 25 h old tick is outside the window");
  assert.equal(record.p50Ms, 80_000);
  assert.equal(record.p95Ms, 250_000);
  assert.deepEqual(record.slow.map((tick) => tick.wallMs), [190_000, 250_000], "the slow ones, newest first");
  const body = renderTickRecord(record, { now: NOW, costPath: COST_PATH });
  assert.equal(body.split("\n", 1)[0], TICK_RECORD_MARKER);
  assert.match(body, /\*\*6\*\* ticks, wall \*\*p50 80\.0 s, p95 250\.0 s\*\*/);
  assert.match(body, /\*\*2\*\* over the 180 s limit/);
  assert.match(body, /\| 190\.0 \| 25\.0 \| `gate` \| 152\.0 \| 15\.0 \|/);
  assert.doesNotMatch(body, /NaN/);
});

test("agent-org#1208: this tick's own line counts once when the cost file holds it and once when appending it failed", () => {
  const own = costLine(181);
  assert.equal(tickRecordOf([own], { now: NOW, current: own }).ticks, 1, "the file holds it: not counted twice");
  assert.equal(tickRecordOf([], { now: NOW, current: own }).ticks, 1, "the file does not: the tick's own line is still the record");
  assert.deepEqual(tickRecordOf([], { now: NOW }), { ticks: 0, p50Ms: null, p95Ms: null, slow: [] }, "no tick is `null`, never a zero");
});

test("agent-org#1208: the table is capped, and the body says how many older slow ticks it left out", () => {
  const lines = Array.from({ length: TICK_RECORD_TABLE_ROWS + 5 }, (_unused, index) => costLine(200, { at: NOW - (index + 1) * 60_000 }));
  const body = renderTickRecord(tickRecordOf(lines, { now: NOW }), { now: NOW, costPath: COST_PATH });
  assert.equal(body.split("\n").filter((row) => row.startsWith("| 20")).length, TICK_RECORD_TABLE_ROWS);
  assert.match(body, /and 5 older slow ticks/);
});

test("agent-org#1208: percentiles are nearest-rank, and an empty list has none", () => {
  assert.equal(percentile([], 50), null);
  assert.equal(percentile([5], 95), 5);
  assert.equal(percentile([1, 2, 3, 4], 50), 2);
  assert.equal(percentile(Array.from({ length: 100 }, (_unused, index) => index + 1), 95), 95);
});

test("agent-org#1208: lines of the cost file that are not cost lines (a cut first line, a blank) are skipped, not fatal", () => {
  const good = JSON.stringify(costLine(60));
  assert.equal(parseCostLines(`ms":123}\n\n${good}\n{"at":1}\n`).length, 1);
});

test("#3730: a longest phase some other process timed has a wall and NO CPU, and the table says n/a rather than printing NaN", () => {
  const line = costLine(181);
  line.phases = { ...line.phases, "github-status": { wallMs: 999_999 } } as typeof line.phases;
  const body = renderTickRecord(tickRecordOf([line], { now: NOW }), { now: NOW, costPath: COST_PATH });
  assert.match(body, /`github-status` \| 1000\.0 \| n\/a/);
  assert.doesNotMatch(body, /NaN/);
});

test("agent-org#1208: a refused write is `unwritten` with the reason, said once, and the NEXT tick (a fast one) retries it and clears it", () => inDir((directory) => {
  const refused = sink({ fail: "find" });
  const first = recording({ dir: directory, line: costLine(181), io: refused.io });
  assert.equal(first.outcome, "unwritten");
  assert.equal(first.state.unwritten?.since, NOW);
  assert.match(first.state.unwritten?.why ?? "", /HTTP 403/);
  assert.doesNotMatch(first.state.unwritten?.why ?? "", /second line/, "one line of what gh said");
  assert.match(first.said.join(""), /TICK RECORD NOT WRITTEN .*the next tick retries it/);

  const still = sink({ fail: "post" });
  const second = recording({ dir: directory, line: costLine(60, { at: NOW + 120_000 }), io: still.io, now: NOW + 120_000 });
  assert.equal(second.outcome, "unwritten");
  assert.equal(second.state.unwritten?.since, NOW, "the unwritten line says since when, not since the last retry");

  const landing = sink({ found: 42 });
  const third = recording({ dir: directory, line: costLine(60, { at: NOW + 240_000 }), io: landing.io, now: NOW + 240_000 });
  assert.equal(third.outcome, "written");
  assert.deepEqual(landing.calls, ["find", "edit 42"]);
  assert.equal(third.state.unwritten, null);
  assert.equal(third.state.commentId, 42);
}));

test("agent-org#1208: an edit refused for a cached id forgets the id, so the retry looks the comment up again (it may have been deleted)", () => inDir((directory) => {
  writeFileSync(join(directory, TICK_RECORD_FILE), JSON.stringify({ commentId: 7, unwritten: null }));
  const done = recording({ dir: directory, line: costLine(181), io: sink({ fail: "edit" }).io });
  assert.equal(done.outcome, "unwritten");
  assert.equal(done.state.commentId, null);
}));

test("agent-org#1208: a row the project does not declare is a refused write with its reason, and calls nothing", () => inDir((directory) => {
  const done = recording({ dir: directory, line: costLine(181), io: { refusal: "the project declaration does not declare units.tickRecordIssue" } });
  assert.equal(done.outcome, "unwritten");
  assert.match(done.state.unwritten?.why ?? "", /units\.tickRecordIssue/);
}));

test("agent-org#1208: org-health's one line names the reason and since when, and there is none while the record is written", () => {
  assert.equal(tickRecordUnwrittenLine({ commentId: 1, row: null, unwritten: null }, NOW), null);
  const line = tickRecordUnwrittenLine({ commentId: null, row: null, unwritten: { since: NOW - 10 * 60_000, why: "gh: HTTP 403" } }, NOW);
  assert.match(line ?? "", /unwritten since 2026-10-04T22:30:04\.000Z \(10 min\): gh: HTTP 403\. Slow ticks are not being recorded and wake nobody\./);
});

test("agent-org#1208: an unreadable state file is an unwritten record, never a quiet one", () => inDir((directory) => {
  const path = join(directory, TICK_RECORD_FILE);
  writeFileSync(path, "{not json");
  assert.match(readTickRecordState(path, NOW).unwritten?.why ?? "", /not valid JSON/);
  assert.deepEqual(readTickRecordState(join(directory, "absent.json"), NOW), { commentId: null, row: null, unwritten: null }, "CONTROL: no file is nothing owed");
}));

test("agent-org#1208: the standing row is read from `units.tickRecordIssue` in the FIRST tracker's repository, and an absent or malformed one is a reason", () => {
  const declared = (units: object) => JSON.stringify({ tracker: [{ key: "", repo: "a11ign/a11ign" }, { key: "agent-org", repo: "a11ign/agent-org" }], units });
  assert.deepEqual(tickRecordTargetFrom(declared({ tickRecordIssue: 1208 })), { repo: "a11ign/a11ign", issue: 1208 });
  for (const bad of [{ tickRecordIssue: "1208" }, { tickRecordIssue: 0 }, { tickRecordIssue: 1.5 }]) {
    assert.match((tickRecordTargetFrom(declared(bad)) as { refusal: string }).refusal, /units\.tickRecordIssue/, JSON.stringify(bad));
  }
  assert.deepEqual(tickRecordTargetFrom(declared({})), { repo: "a11ign/a11ign", issue: null }, "not declared and none created: nothing named yet, which is the one create");
  assert.deepEqual(tickRecordTargetFrom(declared({}), 77), { repo: "a11ign/a11ign", issue: 77 }, "the row the tick created before is the one it keeps using");
  assert.deepEqual(tickRecordTargetFrom(declared({ tickRecordIssue: 1208 }), 77), { repo: "a11ign/a11ign", issue: 1208 }, "a declared row wins over a kept one");
  assert.match((tickRecordTargetFrom("{not json") as { refusal: string }).refusal, /not valid JSON/);
  assert.match((tickRecordTargetFrom(JSON.stringify({ tracker: [], units: { tickRecordIssue: 1 } })) as { refusal: string }).refusal, /no tracker/);
});

test("#3567: the limit is overridable only by a positive number, and a bad one falls back to the constant", () => {
  assert.equal(slowThresholdSeconds({}), TICK_SLOW_SECONDS);
  assert.equal(slowThresholdSeconds({ A11Y_TICK_SLOW_SECONDS: "2" }), 2);
  for (const bad of ["", "0", "-5", "soon"]) assert.equal(slowThresholdSeconds({ A11Y_TICK_SLOW_SECONDS: bad }), TICK_SLOW_SECONDS, bad);
});

const HEALTH_FACTS = { now: NOW, lastMergedAt: NOW - 600_000, work: null, redPrs: [], refusals: {}, drift: null, primarySince: null };
const UNWRITTEN = { commentId: null, row: null, unwritten: { since: NOW - 30 * 60_000, why: "gh: HTTP 403" } };

test("agent-org#1208: the reading is clear while the record is written and trips, with the reason and the first refusal's time, while it is not", () => {
  assert.equal(tickRecordReading({ now: NOW, state: { commentId: 5, row: null, unwritten: null } }).status, "clear");
  const tripped = tickRecordReading({ now: NOW, state: UNWRITTEN });
  assert.equal(tripped.status, "tripped");
  assert.match(tripped.detail, /unwritten since .*\(30 min\): gh: HTTP 403/);
  assert.equal(tripped.firstTrippedAt, UNWRITTEN.unwritten.since);
  assert.equal(tripped.discriminator, `${SIGNALS.TICK_RECORD_UNWRITTEN}@2026-10-04`, "one outage is one key for the day, however many ticks retry");
});

test("agent-org#1208: through `orgHealthReadings` an unwritten record is an order to ceo that names the reason, and a caller that does not ask adds no reading", () => {
  const orders = orgHealthOrders(orgHealthReadings({ ...HEALTH_FACTS, tickRecord: UNWRITTEN } as never)).filter((order) => order.subject === SIGNALS.TICK_RECORD_UNWRITTEN);
  assert.deepEqual(orders.map((order) => order.session), ["ceo"]);
  assert.match(orders[0].prompt, /HTTP 403/);
  assert.doesNotMatch(orders[0].prompt, /undefined/);
  const quiet = orgHealthOrders(orgHealthReadings({ ...HEALTH_FACTS, tickRecord: { commentId: 1, row: null, unwritten: null } } as never)).filter((order) => order.subject === SIGNALS.TICK_RECORD_UNWRITTEN);
  assert.deepEqual(quiet, [], "CONTROL: a written record orders nothing");
  const unasked = orgHealthOrders(orgHealthReadings(HEALTH_FACTS as never)).filter((order) => order.subject === SIGNALS.TICK_RECORD_UNWRITTEN);
  assert.deepEqual(unasked, []);
});

test("agent-org#1208: the class is a DIGEST, which rides the next order and wakes `ceo` only on churn: an unwritten record is never a wake per overrun", () => {
  assert.equal(ORG_HEALTH_CLASSES[SIGNALS.TICK_RECORD_UNWRITTEN].severity, "digest");
});

test("agent-org#1208: WIRING: the gate hands `orgHealthNow` the real record state, so the line is not dead for want of a fact (#2980's lesson)", () => {
  assert.match(workGateSource(), /readTickRecord: \(\) => readTickRecordState\(stateEntryPath\(TICK_RECORD_FILE\)\)/);
});

/** A pid that belonged to a process that has ended. */
function deadPid(): number {
  const ran = spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8" });
  return Number(ran.stdout);
}

test("#3567: no marker is no killed tick, and a marker whose process ENDED is one", () => inDir((directory) => {
  const path = join(directory, TICK_MARKER_FILE);
  assert.equal(readKilledTick(path), null, "CONTROL: nothing there");
  writeStartMarker(path, { at: START, pid: deadPid() });
  assert.deepEqual(readKilledTick(path), { at: START, pid: readMarker(path)?.pid, unreadable: false, phase: null, phaseAt: null });
}));

test("#3567: a marker whose process is still ALIVE is a tick running beside this one, not a killed one", () => inDir((directory) => {
  const path = join(directory, TICK_MARKER_FILE);
  writeStartMarker(path, { at: START, pid: process.ppid });
  assert.equal(readKilledTick(path), null);
}));

test("#3567: a marker that cannot be parsed is STILL a killed tick, said to be unreadable, and not a quiet one", () => inDir((directory) => {
  const path = join(directory, TICK_MARKER_FILE);
  writeFileSync(path, '{"at": 17');
  const marker = readKilledTick(path);
  assert.equal(marker?.unreadable, true);
  const [order] = killedTickOrders(marker, { foundAt: Date.now() + 5000, costPath: COST_PATH });
  assert.match(order.prompt, /MARKER WAS UNREADABLE/);
}));

test("#3567: a tick clears only ITS OWN marker", () => inDir((directory) => {
  const path = join(directory, TICK_MARKER_FILE);
  writeStartMarker(path, { at: START, pid: 4242 });
  clearOwnMarker(path, process.pid);
  assert.equal(existsSync(path), true, "another process's marker is left for its reader");
  clearOwnMarker(path, 4242);
  assert.equal(existsSync(path), false);
  clearOwnMarker(path, 4242);
}));

test("#3567: a killed tick's order names when it started and how long it ran at most, once per start time", () => {
  assert.deepEqual(killedTickOrders(null, { foundAt: START, costPath: COST_PATH }), [], "CONTROL: no marker, no order");
  const found = START + 613_000;
  const [order] = killedTickOrders({ at: START, pid: 1, unreadable: false, phase: null, phaseAt: null }, { foundAt: found, costPath: COST_PATH });
  assert.equal(order.session, "ceo");
  assert.equal(order.subject, TICK_KILLED);
  assert.match(order.prompt, /started at 2026-10-04T21:40:04\.000Z never finished/);
  assert.match(order.prompt, /at most 613\.0 s/);
  assert.equal(order.causeKey, `ceo/${TICK_OVERRAN}/${TICK_KILLED}-${START}`);
});

test("#1542: a killed tick's marker names the phase it was in, and the order says how long it had been in it", () => inDir((directory) => {
  const path = join(directory, TICK_MARKER_FILE);
  phaseMarker(path, { at: START, pid: deadPid() })("recover");
  const marker = readKilledTick(path);
  assert.equal(marker?.phase, "recover");
  const foundAt = (marker?.phaseAt ?? NaN) + 511_000;
  const [order] = killedTickOrders(marker, { foundAt, costPath: COST_PATH });
  assert.match(order.prompt, /recover/);
  assert.match(order.prompt, /8 m 31 s/);
  assert.match(order.prompt, /It was in phase "recover" for at most 8 m 31 s/);
  assert.equal(order.causeKey, `ceo/${TICK_OVERRAN}/${TICK_KILLED}-${START}`);
}));

test("#1542: a marker with only `{at,pid}` gets today's prompt, said to name no phase, under the same causeKey", () => inDir((directory) => {
  const path = join(directory, TICK_MARKER_FILE);
  writeStartMarker(path, { at: START, pid: deadPid() });
  const marker = readKilledTick(path);
  assert.equal(marker?.phase, null, "CONTROL: an older marker names no phase");
  const [order] = killedTickOrders(marker, { foundAt: START + 613_000, costPath: COST_PATH });
  assert.match(order.prompt, /No phase was recorded, so the marker cannot say where it was killed\./);
  assert.match(order.prompt, /A killed tick writes no cost line, so look at the ones before it:/, "today's advice is kept");
  assert.doesNotMatch(order.prompt, /It was in phase/);
  assert.equal(order.causeKey, `ceo/${TICK_OVERRAN}/${TICK_KILLED}-${START}`);
}));

test("#1542: a marker is replaced WHOLE at each boundary through a temporary file, and a refused write leaves the old one whole", () => inDir((directory) => {
  const path = join(directory, TICK_MARKER_FILE);
  const temporary = `${path}.${process.pid}.tmp`;
  writeStartMarker(path, { at: START, pid: 4242, phase: "gate", phaseAt: START });
  mkdirSync(temporary);
  assert.throws(() => writeStartMarker(path, { at: START, pid: 4242, phase: "version", phaseAt: START + 1 }));
  assert.equal(readMarker(path)?.phase, "gate", "CONTROL: the refused write left the marker as it was, whole");
  rmSync(temporary, { recursive: true });
  writeStartMarker(path, { at: START, pid: 4242, phase: "version", phaseAt: START + 1 });
  assert.equal(readMarker(path)?.phase, "version");
  assert.equal(readMarker(path)?.phaseAt, START + 1);
  assert.deepEqual(readdirSync(directory).filter((name) => name.endsWith(".tmp")), [], "the rename leaves no temporary file behind");
}));

test("#1542: a phase write that cannot be made does not throw, is SAID once, and the tick goes on", () => inDir((directory) => {
  const said: string[] = [];
  const blocker = join(directory, "not-a-directory");
  writeFileSync(blocker, "");
  const phase = phaseMarker(join(blocker, TICK_MARKER_FILE), { at: START, pid: 4242 }, (text) => said.push(text));
  assert.doesNotThrow(() => phase("gate"));
  assert.doesNotThrow(() => phase("wake"));
  assert.equal(said.length, 1, "said once, not per phase");
  assert.match(said[0], /TICK PHASE NOT RECORDED at .*A killed tick will not say which phase it was in\./);
  const good: string[] = [];
  phaseMarker(join(directory, "fine", TICK_MARKER_FILE), { at: START, pid: 4242 }, (text) => good.push(text))("gate");
  assert.deepEqual(good, [], "CONTROL: a marker that can be written says nothing");
  assert.equal(readMarker(join(directory, "fine", TICK_MARKER_FILE))?.phase, "gate");
}));

test("#3567: delivery hands `wake` one JSON line per order, and a `wake` that refuses is SAID, never swallowed", () => {
  const [order] = killedTickOrders({ at: START, pid: 1, unreadable: false, phase: null, phaseAt: null }, { foundAt: START + 613_000, costPath: COST_PATH });
  const said: string[] = [];
  const seen: { input: string }[] = [];
  const fake = (status: number) => ((_node: string, _arguments: string[], options: { input: string }) => { seen.push(options); return { status, stdout: "", stderr: "" }; }) as unknown as typeof spawnSync;
  assert.equal(isTickOrderDelivered([], { node: "n", args: [], spawn: fake(0), say: (text) => said.push(text) }), false, "no order, no wake");
  assert.equal(seen.length, 0);
  assert.equal(isTickOrderDelivered([order], { node: "n", args: [], spawn: fake(0), say: (text) => said.push(text) }), true);
  assert.deepEqual(JSON.parse(seen[0].input), order);
  assert.deepEqual(said, []);
  const refused: string[] = [];
  assert.equal(isTickOrderDelivered([order], { node: "n", args: [], spawn: fake(1), say: (text) => refused.push(text) }), false);
  assert.match(refused.join(""), /TICK HEALTH NOT DELIVERED \(tick-killed\).*nowhere to go/);
});

const DECLARATION = (units: object) => JSON.stringify({ tracker: [{ key: "", repo: "a11ign/a11ign" }], units });

test("agent-org#1208: with no row declared the tick creates the standing row ONCE, keeps its number, and never creates a second", () => inDir((directory) => {
  const statePath = join(directory, TICK_RECORD_FILE);
  const created: string[] = [];
  const create = (repository: string) => { created.push(repository); return 4242; };
  const first = standingRowFor({ declarationText: DECLARATION({}), state: readTickRecordState(statePath, NOW), statePath, create });
  assert.deepEqual(first, { repo: "a11ign/a11ign", issue: 4242 });
  assert.equal(readTickRecordState(statePath, NOW).row, 4242, "the number is on disk before anything else is done with it");
  const second = standingRowFor({ declarationText: DECLARATION({}), state: readTickRecordState(statePath, NOW), statePath, create });
  assert.deepEqual(second, { repo: "a11ign/a11ign", issue: 4242 });
  assert.deepEqual(created, ["a11ign/a11ign"], "ONE create across two ticks");
}));

test("agent-org#1208: a declared row is used and nothing is created; a refused create is a reason, retried next tick, never a wake", () => inDir((directory) => {
  const statePath = join(directory, TICK_RECORD_FILE);
  const never = () => { throw new Error("must not create"); };
  assert.deepEqual(standingRowFor({ declarationText: DECLARATION({ tickRecordIssue: 9 }), state: readTickRecordState(statePath, NOW), statePath, create: never }), { repo: "a11ign/a11ign", issue: 9 });
  const refused = standingRowFor({ declarationText: DECLARATION({}), state: readTickRecordState(statePath, NOW), statePath, create: () => { throw new Error("HTTP 403: label lane:ceo"); } });
  assert.match((refused as { refusal: string }).refusal, /could not be created in a11ign\/a11ign \(HTTP 403: label lane:ceo\)/);
  assert.equal(readTickRecordState(statePath, NOW).row, null, "nothing was recorded for a row that does not exist");
}));

test("agent-org#1208: through recordSlowTick the row is created lazily, only when a write is due, and the comment goes to the row it made", () => inDir((directory) => {
  const statePath = join(directory, TICK_RECORD_FILE);
  const asked: string[] = [];
  const io = () => { asked.push("io"); return { find: () => null, post: () => 1, edit: () => {} } as RecordIo; };
  assert.equal(recordSlowTick({ line: costLine(60), costText: "", now: NOW, costPath: COST_PATH, statePath, io, say: () => {} }), "not-due");
  assert.deepEqual(asked, [], "a fast tick with nothing owed does not ask for the row, so it neither reads the declaration nor creates anything");
  assert.equal(recordSlowTick({ line: costLine(181), costText: "", now: NOW, costPath: COST_PATH, statePath, io, say: () => {} }), "written");
  assert.deepEqual(asked, ["io"]);
}));

const HEALTH_NOW = NOW;
const ledgerLine = (agoMs: number, subject: string, cause = TICK_OVERRAN) => `${HEALTH_NOW - agoMs}\tceo/${cause}/${subject}\tceo`;

test("agent-org#1208: tick-overran wakes per day are counted by case from the ledger, a slow wake reads 0 once none is made, and the window is 24 h", () => {
  const ledger = [ledgerLine(60_000, `${TICK_KILLED}-1`), ledgerLine(2 * 3_600_000, `${TICK_KILLED}-2`), ledgerLine(25 * 3_600_000, `${TICK_KILLED}-3`),
    ledgerLine(60_000, "tick-slow-4"), ledgerLine(60_000, "ci-failed-5", "pr-ci"), "garbage", ""].join("\n");
  assert.deepEqual(overranWakesOf(ledger, { now: HEALTH_NOW }), { slow: 1, killed: 2 }, "the day-old killed wake and the other cause are outside it");
  assert.deepEqual(overranWakesOf(ledgerLine(60_000, `${TICK_KILLED}-1`), { now: HEALTH_NOW }), { slow: 0, killed: 1 }, "slow reads 0 when no slow wake was made");
});

test("agent-org#1208: the p50/p95 are read from the record's own cost file, and one line says them with the wakes per day", () => {
  const lines = [60, 70, 80, 90, 100, 110, 120, 130, 140, 250].map((seconds, index) => JSON.stringify({ ...costLine(seconds), at: HEALTH_NOW - (index + 1) * 60_000 }));
  const health = tickHealthOf({ costText: lines.join("\n"), ledgerText: ledgerLine(60_000, `${TICK_KILLED}-1`), now: HEALTH_NOW });
  assert.deepEqual([health.ticks, health.p50Ms, health.p95Ms, health.slow], [10, 100_000, 250_000, 1]);
  assert.deepEqual(health.wakes, { slow: 0, killed: 1 });
  assert.equal(tickWallIsHigh(health), true, "p95 250 s is past the 180 s limit");
  assert.match(tickHealthLine(health), /over 10 ticks in 24 h: p50 100\.0 s, p95 250\.0 s \(limit 180 s; 1 over it, recorded on the standing row and waking nobody\); tick-overran wakes per day: slow 0, killed 1/);
  const unread = tickHealthOf({ costText: lines.join("\n"), ledgerText: null, now: HEALTH_NOW });
  assert.equal(unread.wakes, null, "an unreadable ledger is not a zero");
  assert.match(tickHealthLine(unread), /wakes per day: not read/);
});

test("agent-org#1208: the org-health wall reading is clear below the limit (and still carries the figures), trips once a day above it, and is a DIGEST", () => {
  const fast = tickHealthOf({ costText: [60, 70, 80].map((s, i) => JSON.stringify({ ...costLine(s), at: HEALTH_NOW - (i + 1) * 60_000 })).join("\n"), ledgerText: "", now: HEALTH_NOW });
  const clear = tickWallReading({ day: "2026-10-04", health: fast });
  assert.equal(clear.status, "clear");
  assert.match(clear.detail, /p50 70\.0 s, p95 80\.0 s/);
  const slow = tickHealthOf({ costText: [60, 70, 200, 300].map((s, i) => JSON.stringify({ ...costLine(s), at: HEALTH_NOW - (i + 1) * 60_000 })).join("\n"), ledgerText: "", now: HEALTH_NOW });
  const tripped = tickWallReading({ day: "2026-10-04", health: slow });
  assert.equal(tripped.status, "tripped");
  assert.equal(tripped.discriminator, `${SIGNALS.TICK_WALL_HIGH}@2026-10-04`);
  assert.equal(tickWallReading({ day: "2026-10-04", health: null }).status, "clear", "no cost file is the tick's own line to say, not this reading's");
  assert.equal(tickWallReading({ day: "2026-10-04", health: tickHealthOf({ costText: "", ledgerText: "", now: HEALTH_NOW }) }).status, "clear");
  assert.equal(ORG_HEALTH_CLASSES[SIGNALS.TICK_WALL_HIGH].severity, "digest");
  const orders = orgHealthOrders(orgHealthReadings({ ...HEALTH_FACTS, tickHealth: slow } as never)).filter((order) => order.subject === SIGNALS.TICK_WALL_HIGH);
  assert.equal(orders.length, 1);
  assert.equal(orgHealthOrders(orgHealthReadings({ ...HEALTH_FACTS, tickHealth: fast } as never)).filter((order) => order.subject === SIGNALS.TICK_WALL_HIGH).length, 0);
});

test("agent-org#1208: the weekly report prints the same two figures from the same files, and says so when the cost file is unreadable", () => inDir((directory) => {
  writeFileSync(join(directory, "tick-cost.jsonl"), [60, 250].map((s, i) => JSON.stringify({ ...costLine(s), at: HEALTH_NOW - (i + 1) * 60_000 })).join("\n"));
  writeFileSync(join(directory, "wake-ledger"), `${ledgerLine(60_000, `${TICK_KILLED}-1`)}\n`);
  const [line] = tickHealthFooter(directory, HEALTH_NOW);
  assert.match(line, /^TICK HEALTH \(last 24 h, the record's own cost file\): tick wall over 2 ticks in 24 h: p50 60\.0 s, p95 250\.0 s .*tick-overran wakes per day: slow 0, killed 1$/);
  assert.match(tickHealthFooter(join(directory, "absent"), HEALTH_NOW)[0], /^TICK HEALTH: not read: .*tick-cost\.jsonl could not be read$/);
}));

test("agent-org#1208: the standing row's body names the declaration key and its title says what it is (the create itself is the code host's: plugins/github/rows/writes.test.ts)", () => {
  assert.match(tickRecordRowBody(), /units\.tickRecordIssue/);
  assert.match(TICK_RECORD_ROW_TITLE, /^Tick record/);
});
