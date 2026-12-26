// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Nothing here reaches the network, a real `gh`, the fleet or the lab: every directory is a temp one this file builds and deletes, `systemctl` is a stub wherever the code under test would call it, and the rendered units are read, not installed. The candidate's child process is answered by a stand-in; the command line and the real child are in `shadow-window-arm.e2e.test.ts`.
 * The shadow window is a separate `Type=oneshot` unit pair beside the work-tick unit, which runs the candidate runner every two minutes, ends itself, and records a gap as a row.
 * What this file pins is what keeps the arrangement from being a cut-over: the live unit's text does not move, the shadow service shares nothing with it, and the window stops by itself on either of two clocks.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HARD_STOP_MS, WINDOW_TICKS, readRecordRows, readWindowMarker, ticksRecorded, windowTick } from "../../shadow-window-program.ts";
import { SHADOW_WINDOW_MARKER, tapShadowReads } from "../../readings/shadow-reads.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import { arm, candidateStandIn, MINUTE, run, T0, TICK, TIMER, withRig, writeTick } from "./shadow-window-arm.test.support.ts";
import type { KindAndCauseRow, RecordRow, TimedRecordRow } from "./shadow-window-arm.types.ts";

after(standInForFile(candidateStandIn));

const failing = () => {
  throw new Error("systemctl: no bus");
};

/**
 * A record of `count` ticks at the live cadence from T0, in the shape a run writes them.
 * @param record the record file to write
 * @param count how many ticks to write
 */
function writeRecord(record: string, count: number) {
  mkdirSync(join(record, ".."), { recursive: true });
  const rows = Array.from({ length: count }, (_, i) => ({ tick: T0 + i * TICK, tickMs: T0 + i * TICK, utc: new Date(T0 + i * TICK).toISOString(), differences: [], bootId: "boot-a" }));
  writeFileSync(record, rows.map((row) => `${JSON.stringify(row)}\n`).join(""));
}

test("--arm creates the marker whose content is T0, T-end (1,440 ticks later) and the hard stop (52 hours), naming the candidate and tool commits", () => {
  withRig((fixture) => {
    assert.equal(readWindowMarker(fixture.live), null, "no marker before arming: the window is not open");
    const armed = arm(fixture);
    assert.equal(armed.t0, "2026-10-02T12:00:00.000Z");
    assert.equal(armed.tEnd, new Date(T0 + WINDOW_TICKS * TICK).toISOString());
    assert.equal(armed.tEnd, "2026-10-04T12:00:00.000Z", "1,440 ticks at two minutes is 48 hours");
    assert.equal(armed.hardStop, new Date(T0 + HARD_STOP_MS).toISOString());
    assert.equal(armed.hardStop, "2026-10-04T16:00:00.000Z");
    assert.deepEqual([armed.candidate.commit, armed.tool.commit], ["cand-sha", "tool-sha"], "the pair the arming comment names");
    assert.deepEqual(readWindowMarker(fixture.live), { t0: armed.t0, tEnd: armed.tEnd, hardStop: armed.hardStop });
    assert.ok(existsSync(join(fixture.live, SHADOW_WINDOW_MARKER)));
    assert.equal(readdirSync(fixture.live).filter((name) => name.endsWith(".tmp")).length, 0, "no temp file is left in the live directory");
  });
});

test("the marker --arm writes is the one the live gate's tap reads as OPEN, and with no marker the tap records nothing", () => {
  withRig((fixture) => {
    const reads = join(fixture.root, "tap-live");
    mkdirSync(reads);
    assert.equal(tapShadowReads({ args: {}, orders: [], tick: T0, stateDir: reads, log: () => undefined }).recorded, false, "dormant before arming");
    arm({ ...fixture, live: reads, copy: join(fixture.root, "tap-copy"), record: join(fixture.root, "tap", "d.jsonl") });
    assert.equal(tapShadowReads({ args: {}, orders: [], tick: T0, stateDir: reads, log: () => undefined }).recorded, true, "the armed marker switches the tap on");
  });
});

test("--arm is refused when the candidate's closure differs, names the file, and stops complaining once it is restored (both directions)", () => {
  withRig((fixture) => {
    const helper = join(fixture.root, "candidate", "src", "lib", "helper.mjs");
    const original = readFileSync(helper, "utf8");
    writeFileSync(helper, "export const helper = (decide) => (args) => decide(args).slice(1);\n");
    assert.throws(() => arm(fixture), /does not correspond[^]*1 of 2 files[^]*lib\/helper\.mjs/);
    assert.equal(readWindowMarker(fixture.live), null, "a refused arming creates no marker");
    writeFileSync(helper, original);
    assert.doesNotThrow(() => arm(fixture), "restored, the same call arms");
  });
  withRig((fixture) => {
    writeFileSync(join(fixture.root, "candidate", "src", "unrelated.mjs"), "export const x = 2;\n");
    assert.doesNotThrow(() => arm(fixture), "a file OUTSIDE the gate's import closure may differ: the closure is what the freeze covers");
  });
  withRig((fixture) => {
    rmSync(join(fixture.tool, "src", "lib", "helper.mjs"));
    assert.throws(() => arm(fixture), /lib\/helper\.mjs/, "a candidate file this checkout lacks is named too");
  });
});

test("--arm happens once: an armed window and a record that already holds rows are both refused, naming what they hold", () => {
  withRig((fixture) => {
    arm(fixture);
    assert.throws(() => arm(fixture, new Date(T0 + MINUTE)), /already armed \(T0 2026-10-02T12:00:00\.000Z\)/);
    assert.equal(readWindowMarker(fixture.live)?.t0, "2026-10-02T12:00:00.000Z", "the second call changed nothing");
  });
  withRig((fixture) => {
    writeRecord(fixture.record, 3);
    assert.throws(() => arm(fixture), /already holds rows/);
    assert.equal(readWindowMarker(fixture.live), null);
  });
});

test("a marker with no T0 (a `touch`) REFUSES instead of opening a window nothing can stop", () => {
  withRig((fixture) => {
    writeFileSync(join(fixture.live, SHADOW_WINDOW_MARKER), "");
    assert.throws(() => readWindowMarker(fixture.live), /not JSON/);
    writeFileSync(join(fixture.live, SHADOW_WINDOW_MARKER), "{}");
    assert.throws(() => readWindowMarker(fixture.live), /carries no T0/);
  });
});

test("DORMANT: with no marker a windowed run writes nothing and disables nothing", () => {
  withRig((fixture) => {
    writeTick(fixture.live, T0);
    assert.equal(run(fixture, new Date(T0 + TICK)).status, "NOT-OPEN");
    assert.equal(existsSync(fixture.record), false, "no record is created");
    assert.equal(existsSync(fixture.copy), false, "no copy is made");
    assert.deepEqual(fixture.stopped, []);
  });
});

test("POSITIVE CONTROL: a record of exactly 1,440 ticks STOPS the window -- stop row, timer disabled, marker removed, and the waiting tick is NOT run", () => {
  withRig((fixture) => {
    arm(fixture);
    writeRecord(fixture.record, WINDOW_TICKS);
    writeTick(fixture.live, T0 + WINDOW_TICKS * TICK);
    const result = run(fixture, new Date(T0 + 40 * 60 * MINUTE));
    assert.deepEqual([result.status, result.cause, result.ticks], ["STOPPED", "count", WINDOW_TICKS]);
    assert.deepEqual(fixture.stopped, [TIMER], "the runner disabled its own timer, once");
    assert.equal(existsSync(join(fixture.live, SHADOW_WINDOW_MARKER)), false, "the marker is gone, so the live gate's tap is off");
    const rows = readRecordRows(fixture.record);
    assert.equal(ticksRecorded(rows), WINDOW_TICKS, "the pending tick was not recorded after the stop");
    assert.deepEqual(rows.filter((row: RecordRow) => row.kind !== undefined).map((row: KindAndCauseRow) => [row.kind, row.cause]), [["stop", "count"]]);
  });
});

test("a record of 1,439 ticks before T-end does NOT stop it; a quiet run leaves it open, and the 1,440th tick stops it in the same run", () => {
  withRig((fixture) => {
    arm(fixture);
    writeRecord(fixture.record, WINDOW_TICKS - 1);
    const before = new Date(T0 + 47 * 60 * MINUTE);
    assert.equal(run(fixture, before).status, "QUIET");
    assert.deepEqual(fixture.stopped, [], "not stopped");
    assert.ok(existsSync(join(fixture.live, SHADOW_WINDOW_MARKER)), "still open");
    writeTick(fixture.live, T0 + (WINDOW_TICKS - 1) * TICK);
    const last = run(fixture, before);
    assert.deepEqual([last.status, last.cause, last.ticks], ["STOPPED", "count", WINDOW_TICKS]);
    assert.ok(last.record, "the 1,440th tick was recorded before it stopped");
    assert.deepEqual(fixture.stopped, [TIMER]);
  });
});

test("the hard stop fires at T0 plus 52 hours with fewer ticks, and one millisecond before it does not", () => {
  withRig((fixture) => {
    arm(fixture);
    writeRecord(fixture.record, 100);
    assert.equal(run(fixture, new Date(T0 + HARD_STOP_MS - 1)).status, "QUIET", "BOUNDARY CONTROL: the instant before the hard stop");
    assert.deepEqual(fixture.stopped, []);
    const result = run(fixture, new Date(T0 + HARD_STOP_MS));
    assert.deepEqual([result.status, result.cause, result.ticks], ["STOPPED", "wall-clock", 100]);
    assert.deepEqual(fixture.stopped, [TIMER]);
    assert.equal(existsSync(join(fixture.live, SHADOW_WINDOW_MARKER)), false);
  });
});

test("a stop whose timer could not be disabled is retried, not forgotten: the stop row stays, the marker stays, and the next run finishes the job", () => {
  withRig((fixture) => {
    arm(fixture);
    writeRecord(fixture.record, 100);
    assert.throws(() => run(fixture, new Date(T0 + HARD_STOP_MS), { disableTimer: failing }), /no bus/);
    assert.ok(existsSync(join(fixture.live, SHADOW_WINDOW_MARKER)), "the marker is kept, so the next run can find the window");
    assert.equal(readRecordRows(fixture.record).filter((row: RecordRow) => row.kind === "stop").length, 1);
    const again = run(fixture, new Date(T0 + HARD_STOP_MS + TICK));
    assert.equal(again.status, "ENDED");
    assert.deepEqual(fixture.stopped, [TIMER]);
    assert.equal(existsSync(join(fixture.live, SHADOW_WINDOW_MARKER)), false);
    assert.equal(readRecordRows(fixture.record).filter((row: RecordRow) => row.kind === "stop").length, 1, "a second stop row is not written");
    assert.equal(run(fixture, new Date(T0 + HARD_STOP_MS + 2 * TICK)).status, "NOT-OPEN", "and the window is then dormant");
  });
});

const lastTwo = (record: string) => readRecordRows(record).slice(-2);

test("POSITIVE CONTROL: one gap records a gap row naming the time and the cause, and every tick is still counted", () => {
  withRig((fixture) => {
    arm(fixture);
    const now = new Date(T0 + 30 * MINUTE);
    writeTick(fixture.live, T0);
    writeTick(fixture.live, T0 + TICK);
    writeTick(fixture.live, T0 + 4 * TICK);
    writeTick(fixture.live, T0 + 5 * TICK);
    for (let i = 0; i < 4; i += 1) assert.equal(run(fixture, now).status, "RECORDED");
    const rows = readRecordRows(fixture.record);
    assert.equal(ticksRecorded(rows), 4, "all four ticks are counted: a gap does not drop the rest");
    const gaps = rows.filter((row: RecordRow) => row.kind === "gap");
    assert.equal(gaps.length, 1, "ONE gap row");
    assert.deepEqual(gaps[0], { kind: "gap", at: now.toISOString(), missing: 2, firstMissingUtc: new Date(T0 + 2 * TICK).toISOString(),
      lastMissingUtc: new Date(T0 + 3 * TICK).toISOString(), causes: ["no-tap-file"] });
    assert.deepEqual(rows.map((row: RecordRow) => row.kind ?? "tick"), ["tick", "tick", "gap", "tick", "tick"], "the gap row sits BEFORE the tick that revealed it");
    assert.equal(run(fixture, now).status, "QUIET", "and a recorded gap is not re-recorded");
  });
});

test("POSITIVE CONTROL: a tap file from BEFORE T0 is not a tick of the window: it is skipped, counts for nothing, and makes no gap (the 2026-10-01 arming)", () => {
  withRig((fixture) => {
    const stale = T0 - 6 * 60 * MINUTE;
    writeTick(fixture.live, stale);
    arm(fixture);
    assert.equal(run(fixture, new Date(T0 + MINUTE)).status, "QUIET", "a live directory holding only a pre-T0 file has nothing to record");
    assert.equal(readRecordRows(fixture.record).length, 0, "and wrote no row");
    writeTick(fixture.live, T0 + TICK);
    assert.equal(run(fixture, new Date(T0 + 3 * MINUTE)).status, "RECORDED");
    const rows = readRecordRows(fixture.record);
    assert.deepEqual(rows.map((row: TimedRecordRow) => row.tickMs ?? row.kind), [T0 + TICK], "the post-T0 tick is the FIRST row, and there is no gap row ahead of it");
    assert.equal(ticksRecorded(rows), 1);
  });
});

test("a record the first armed run already wrote with a pre-T0 tick and its false gap row is read from T0: neither counts, and the next tick adds no new gap", () => {
  withRig((fixture) => {
    arm(fixture);
    const stale = T0 - 6 * 60 * MINUTE;
    const row = (tickMs: number) => ({ tick: tickMs, tickMs, utc: new Date(tickMs).toISOString(), differences: [], bootId: "boot-a" });
    const gap = { kind: "gap", at: new Date(T0 + MINUTE).toISOString(), missing: 194, firstMissingUtc: new Date(stale + TICK).toISOString(),
      lastMissingUtc: new Date(T0 - TICK).toISOString(), causes: ["no-tap-file"] };
    mkdirSync(join(fixture.record, ".."), { recursive: true });
    writeFileSync(fixture.record, [row(stale), gap, row(T0 + TICK)].map((line) => `${JSON.stringify(line)}\n`).join(""));
    assert.equal(ticksRecorded(readRecordRows(fixture.record)), 2, "the unqualified count still reads the stale row, as the stored record does");
    assert.equal(ticksRecorded(readRecordRows(fixture.record), T0), 1, "from T0 it is ONE tick");
    writeTick(fixture.live, stale);
    writeTick(fixture.live, T0 + 2 * TICK);
    assert.equal(run(fixture, new Date(T0 + 5 * MINUTE)).status, "RECORDED");
    const rows = readRecordRows(fixture.record);
    assert.equal(rows.filter((line: RecordRow) => line.kind === "gap").length, 1, "still only the one gap row already there");
    assert.equal(ticksRecorded(rows, T0), 2);
  });
});

test("a record holding ONLY a pre-T0 tick starts the window at the next real tick: no gap row is written for the hours before T0", () => {
  withRig((fixture) => {
    arm(fixture);
    const stale = T0 - 6 * 60 * MINUTE;
    mkdirSync(join(fixture.record, ".."), { recursive: true });
    writeFileSync(fixture.record, `${JSON.stringify({ tick: stale, tickMs: stale, utc: new Date(stale).toISOString(), differences: [], bootId: "boot-a" })}\n`);
    writeTick(fixture.live, T0 + TICK);
    assert.equal(run(fixture, new Date(T0 + 3 * MINUTE)).status, "RECORDED");
    assert.deepEqual(readRecordRows(fixture.record).map((row: RecordRow) => row.kind ?? "tick"), ["tick", "tick"], "no gap row between them");
    assert.equal(ticksRecorded(readRecordRows(fixture.record), T0), 1);
  });
});

test("a gap across a host restart names it, and a gap across a refused run names that, and both together name both", () => {
  withRig((fixture) => {
    arm(fixture);
    writeTick(fixture.live, T0);
    run(fixture, new Date(T0 + TICK), { bootId: "boot-a" });
    writeTick(fixture.live, T0 + 3 * TICK);
    run(fixture, new Date(T0 + 8 * MINUTE), { bootId: "boot-b" });
    assert.deepEqual(lastTwo(fixture.record)[0].causes, ["host-restarted"]);
  });
  withRig((fixture) => {
    arm(fixture);
    writeTick(fixture.live, T0);
    run(fixture, new Date(T0 + TICK));
    rmSync(fixture.copy, { recursive: true });
    mkdirSync(fixture.copy, { recursive: true });
    writeFileSync(join(fixture.copy, "someone-elses-file"), "x");
    writeTick(fixture.live, T0 + 2 * TICK);
    assert.throws(() => run(fixture, new Date(T0 + 3 * TICK)), /not empty and was not made by this runner/);
    const refused = readRecordRows(fixture.record).filter((row: RecordRow) => row.kind === "refused");
    assert.equal(refused.length, 1, "a refused run is a row");
    assert.equal(refused[0].at, new Date(T0 + 3 * TICK).toISOString(), "naming the time");
    assert.match(refused[0].cause, /not empty and was not made by this runner/, "and the cause");
    rmSync(fixture.copy, { recursive: true });
    writeTick(fixture.live, T0 + 5 * TICK);
    run(fixture, new Date(T0 + 8 * MINUTE), { bootId: "boot-b" });
    run(fixture, new Date(T0 + 9 * MINUTE), { bootId: "boot-b" });
    const gap = readRecordRows(fixture.record).find((row: RecordRow) => row.kind === "gap");
    assert.deepEqual(gap?.causes, ["runner-refused", "host-restarted"]);
  });
});

test("a refusal because the RECORD is inside the live directory writes no row there: the live directory is never a place to write one", () => {
  withRig((fixture) => {
    arm(fixture);
    const inside = join(fixture.live, "diff.jsonl");
    const before = readdirSync(fixture.live).toSorted(compareCodeUnits);
    assert.throws(() => windowTick({ liveDir: fixture.live, copyDir: fixture.copy, recordPath: inside, candidate: fixture.candidate, timerUnit: TIMER, now: new Date(T0), bootId: "b",
      disableTimer: () => undefined }), /inside the live state directory/);
    assert.deepEqual(readdirSync(fixture.live).toSorted(compareCodeUnits), before);
  });
});

test("an ordinary windowed tick leaves the live directory's bytes alone, apart from the tap's own files it reads", () => {
  withRig((fixture) => {
    arm(fixture);
    writeTick(fixture.live, T0);
    const bytes = (directory: string): Record<string, string> => Object.fromEntries(readdirSync(directory).flatMap((name) => {
      const path = join(directory, name);
      return statSync(path).isDirectory() ? Object.entries(bytes(path)).map(([k, v]) => [`${name}/${k}`, v]) : [[name, readFileSync(path, "utf8")]];
    }));
    const before = bytes(fixture.live);
    assert.ok(Object.keys(before).length >= 3, "POSITIVE CONTROL: the live directory holds the marker, a ledger and a tap file");
    assert.equal(run(fixture, new Date(T0 + TICK)).status, "RECORDED");
    assert.deepEqual(bytes(fixture.live), before);
  });
});
