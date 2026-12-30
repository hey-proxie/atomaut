/** The work tick's call: it never waits, so a queued entry is settled by a later tick. */
import { homedir } from "node:os";

import { present } from "../../lib/present.ts";
import { realQueue } from "../converse.ts";
import { dueSinceLastPass } from "./due.ts";
import { isEntryLeft, judge, seatStage } from "./judge.ts";
import { finish, writeState } from "./run-record.ts";
import { readState, selftestPaths, TAKEN_WITHIN_MS } from "./selftest-state.ts";
import { sendSelftest } from "./send.ts";
import type { SettlePendingInput, SettleSentInput, SkipRunInput, TickOptions, TickOutcome } from "./tick.types.ts";

/**
 * THE WORK TICK'S CALL: never waits. A queued entry is remembered in the state file and settled by a later tick; everything else is judged now.
 * @param options the release, the clock and the ports; the release is always given, the rest are optional
 * @param options.home the home directory the state and ledger are under
 * @param options.env the environment, which may name the host file
 * @param options.now returns the current time in ms
 * @param options.current the checkout's release version, or null when it is at no tag
 * @param options.changedFiles the files changed between two versions, or null when that cannot be read
 * @param options.queue the queue port, the real one when left out
 * @param options.queuePath the queue file, the port's own default when left out
 * @param options.agents returns the seats' labels and statuses, or null when the roster cannot be read
 * @param options.recorder the recording provider, a fresh one when left out
 */
export async function tickSelftest({ home = homedir(), env: environment = process.env, now = Date.now, current, changedFiles, queue, queuePath, agents, recorder }: TickOptions): Promise<TickOutcome> {
  const paths = selftestPaths(home, environment);
  const state = readState(paths.state);
  const at = now();
  if (state.pending !== null) return settlePending({ paths, state, at, queue, queuePath });
  const due = dueSinceLastPass({ state, current, changedFiles, at });
  if (current === null || !due.run) return skipRun({ path: paths.state, state, current, due });
  const reading = await sendSelftest({ home, env: environment, now, queue, queuePath, agents, recorder });
  return settleSent({ paths, state, current, at, reading, reason: due.reason });
}

function skipRun({ path, state, current, due }: SkipRunInput): TickOutcome {
  if (due.settled) writeState(path, { ...state, decidedFor: current });
  return { lines: [`messaging selftest: not run, ${due.reason}`], report: null };
}

function settleSent({ paths, state, current, at, reading, reason }: SettleSentInput): TickOutcome {
  const verdict = judge(reading, null);
  if (verdict.result === "pending") {
    writeState(paths.state, { ...state, lastAttemptAt: at, pending: { version: current, handoff: reading.line?.handoff, taker: reading.line?.taker, queuedAt: at, updateId: reading.updateId, degraded: verdict.degraded } });
    return { lines: [`messaging selftest: sent for ${current} (${reason}); waiting for ${reading.line?.taker} to take ${reading.line?.handoff}`], report: null };
  }
  return finish({ paths, state, current, verdict, at, updateId: reading.updateId, lead: reason });
}

async function settlePending({ paths, state, at, queue, queuePath }: SettlePendingInput): Promise<TickOutcome> {
  const pending = present(state.pending, "the run waiting for the seat");
  const port = queue ?? (await realQueue());
  const isTaken = isEntryLeft({ queue: port, queuePath }, pending.handoff);
  if (!isTaken && at - pending.queuedAt < TAKEN_WITHIN_MS) return { lines: [`messaging selftest: still waiting for ${pending.taker} to take ${pending.handoff}`], report: null };
  const line = { delivery: "queued", handoff: pending.handoff, taker: pending.taker };
  const seat = seatStage(line, isTaken);
  const verdict = seat.ok ? { result: pending.degraded ? "degraded" : "pass", stage: null, detail: seat.note } : { result: "red", stage: "seat", detail: seat.note };
  return finish({ paths, state, current: pending.version, verdict, at, updateId: pending.updateId, lead: "settled" });
}
