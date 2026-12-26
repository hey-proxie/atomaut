// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh

/**
 * #3040: `incident:gate-crash` CANNOT SEE A TICK THAT CRASHED, because the unit's last-run time moves on a crashed tick.
 *
 * On 2026-10-02 the work-tick unit ran 63 ticks that each died at import (15:23Z to about 17:40Z) and `InactiveEnterTimestamp` advanced on every one
 * exactly as on a good tick. The tick therefore writes a record of its own, and ONLY when it reaches the end of `main()`; the incident reads that.
 * Nothing here reaches the network, a real gh or a real herdr, and no order can reach a session.
 * A CRASH OF THE PROCESS ITSELF is `work-tick-completion-record.e2e.test.ts`'s: it needs the preload and a real throw.
 * ERASABLE TYPESCRIPT ONLY: node strips the types itself, so there is no enum, namespace or parameter property here.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { EXIT } from "../../work-tick-program.ts";
import { COMPLETION_FILE, completionPath, readCompletion, writeCompletion } from "../../lib/state-files/tick-completion.ts";
import { DEFAULT_INCIDENT_CONFIG, gateCrashEvents } from "../../messaging/sources/incidents.ts";
import { TICK_INTERVAL_MS } from "../../messaging/sources/stall.ts";
import { withTemporaryDirectory } from "../../work-tick-cost/tick-run-fixture.ts";
import { tickHere, type TickAnswers } from "../../work-tick-cost/tick-in-process.test.support.ts";
import type { TickPreparation } from "./work-tick-completion-record.types.ts";

const SRC = fileURLToPath(new URL("../..", import.meta.url));
const TICKS = 63;

/**
 * One tick in this process, over a ledger of its own.
 * @param answers what the gate and `wake` answer
 * @param prepare lays anything in the tick's folder before it starts
 */
function runTick(answers: TickAnswers = {}, prepare: TickPreparation = () => undefined) {
  return withTemporaryDirectory("tick-record-", (directory) => {
    prepare(directory);
    const { status, stderr, record } = tickHere(directory, answers);
    return { ran: { status, stderr }, record };
  });
}

test("#3040: a QUIET tick writes the record, with the time it finished and the code it exits with", () => {
  const before = Date.now();
  const { ran, record } = runTick();
  const window = { before, after: Date.now() };
  assert.equal(ran.status, EXIT.QUIET, ran.stderr);
  assert.ok(record !== null, "a tick that reached the end of main() is on record");
  assert.equal(record.exit, EXIT.QUIET);
  assert.ok(record.at >= window.before && record.at <= window.after, `${record.at} is not within the run ${window.before}..${window.after}`);
});

test("#3040 POSITIVE CONTROL: a tick whose orders had nowhere to go (ATTENTION, exit 1) STILL writes the record, and is NOT an incident", () => {
  const { ran, record } = runTick({ gate: () => ({ status: 1 }), wake: () => ({ status: 1 }) });
  assert.equal(ran.status, EXIT.ATTENTION, ran.stderr);
  assert.ok(record !== null, "the organisation waiting is not the gate crashing");
  assert.equal(record.exit, EXIT.ATTENTION);
  const now = record.at + TICK_INTERVAL_MS;
  const [event] = gateCrashEvents({ failed: false, lastRunAt: now - 1000, lastRecordAt: record.at }, now, DEFAULT_INCIDENT_CONFIG);
  assert.equal(event.resolved, true);
});

test("#3040: a tick that could not ASK (the gate exited 2) completed too, and says exit 2", () => {
  const { ran, record } = runTick({ gate: () => ({ status: 2 }) });
  assert.equal(ran.status, EXIT.CANNOT_ASK, ran.stderr);
  assert.equal(record?.exit, EXIT.CANNOT_ASK);
});

test("#3040: a gate or a `wake` that ended with the crash status leaves no record", () => {
  const gate = runTick({ gate: () => ({ status: EXIT.CRASH }) });
  assert.equal(gate.ran.status, EXIT.CRASH, gate.ran.stderr);
  assert.equal(gate.record, null);
  const wake = runTick({ gate: () => ({ status: 1 }), wake: () => ({ status: EXIT.CRASH }) });
  assert.equal(wake.ran.status, EXIT.CRASH, wake.ran.stderr);
  assert.equal(wake.record, null);
});

test("#3040: a record that cannot be WRITTEN is said on stderr and does not turn a finished tick into a failure", () => {
  const { ran } = runTick({}, (directory) => mkdirSync(completionPath(join(directory, "ledger.jsonl"))));
  assert.equal(ran.status, EXIT.QUIET, "the tick did its work");
  assert.match(ran.stderr, /COMPLETION NOT RECORDED at .*work-tick-completion\.json/);
});

function assertRecordReadsBackInTemporaryDirectory() {
  const directory = mkdtempSync(join(tmpdir(), "tick-record-read-"));
  try {
    assertRecordReadsBack(join(directory, COMPLETION_FILE));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function assertRecordReadsBack(path: string) {
  assert.throws(() => readCompletion(path), TypeError);
  writeCompletion(path, { at: 1790950909000, exit: 0 });
  assert.deepEqual(readCompletion(path), { at: 1790950909000, exit: 0 });
  writeFileSync(path, "{");
  assert.throws(() => readCompletion(path), TypeError);
}

test("#3040: the record sits beside the ledger, and an absent or unreadable one is a TypeError", () => {
  assert.equal(completionPath("/state/agent-org/wake-ledger"), `/state/agent-org/${COMPLETION_FILE}`);
  assertRecordReadsBackInTemporaryDirectory();
});

test("#3040 end to end: after a real completed tick, 63 intervals in which the unit keeps RUNNING and no record is written are the incident, and it names that tick", () => {
  const { record } = runTick();
  assert.ok(record !== null);
  const outcomes = Array.from({ length: TICKS }, (_, index) => {
    const started = record.at + (index + 1) * TICK_INTERVAL_MS;
    return gateCrashEvents({ failed: false, lastRunAt: started + 1000, lastRecordAt: record.at }, started + 2000, DEFAULT_INCIDENT_CONFIG)[0];
  });
  const firstDown = outcomes.findIndex((event) => event.resolved === false) + 1;
  assert.ok(firstDown >= 1 && firstDown <= DEFAULT_INCIDENT_CONFIG.gateStaleTicks, `the incident opened at interval ${firstDown}, past gateStaleTicks`);
  assert.ok(outcomes.slice(firstDown - 1).every((event) => event.resolved === false));
  assert.ok(String(outcomes[TICKS - 1].text).includes(new Date(record.at).toISOString()), String(outcomes[TICKS - 1].text));
  assert.match(String(outcomes[TICKS - 1].text), /ticks are still starting/);
});

function assertIntervalResolves(recordAt: number, index: number) {
  const finished = recordAt + index * TICK_INTERVAL_MS;
  const [event] = gateCrashEvents({ failed: false, lastRunAt: finished, lastRecordAt: finished }, finished + 1000, DEFAULT_INCIDENT_CONFIG);
  assert.equal(event.resolved, true, `interval ${index}`);
}

test("#3040 POSITIVE CONTROL: 63 consecutive intervals in which each tick completes and records are never an incident", () => {
  const { record } = runTick();
  assert.ok(record !== null);
  for (let index = 1; index <= TICKS; index += 1) {
    assertIntervalResolves(record.at, index);
  }
});

test("#3040: every way out of main() goes through finish(), so none can skip the record", () => {
  const source = readFileSync(join(SRC, "work-tick-program.ts"), "utf8");
  assert.equal((source.match(/process\.exit\(/g) ?? []).length, 1, "ONE exit in the tick (finish), so no path out of main() skips the record");
  assert.equal((source.match(/hands\.exit\(/g) ?? []).length, 1, "and `finish` alone asks for it");
});
