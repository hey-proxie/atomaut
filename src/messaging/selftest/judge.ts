/** The judge of a sent self-test: which of the four stages of the path failed, waiting for a queued entry when asked to. */
import { present } from "../../lib/present.ts";
import { ACKNOWLEDGEMENT, FALLBACK_RECIPIENT, RECIPIENT } from "../converse.ts";
import type { LedgerLine } from "../ledger/ledger.types.ts";
import type { Judgement, JudgeWaitingOptions, QueueLocation, SeatLine, SelftestReading, Stage } from "./judge.types.ts";
import { TAKEN_WITHIN_MS } from "./selftest-state.ts";

const POLL_MS = 5000;

/**
 * Judge a reading, waiting for a queued entry to be taken. `sleep` and `now` are injected so a test owns the clock.
 * The bound is ten minutes: a queued entry waits at most about one tick gap (411 s) and then the tick's own run to the queue phase (about 484 s), a reading of
 * `~/.cache/a11ign/tick-cost.jsonl` taken at one moment, so re-derive it before moving it.
 * @param reading the reading `sendSelftest` returned
 * @param options the clock and the bound, all optional
 * @param options.now returns the current time in ms
 * @param options.sleep waits between polls of the queue
 * @param options.boundMs how long to wait for the entry to be taken
 */
export async function judgeWaiting(reading: SelftestReading, { now = Date.now, sleep = (ms) => new Promise<void>((resolve) => { setTimeout(resolve, ms); }), boundMs = TAKEN_WITHIN_MS }: JudgeWaitingOptions = {}) {
  const handoff = reading.line?.delivery === "queued" ? reading.line.handoff ?? null : null;
  const started = now();
  let taken = handoff === null ? null : isEntryLeft(reading, handoff);
  while (handoff !== null && !taken && now() - started < boundMs) {
    await sleep(POLL_MS);
    taken = isEntryLeft(reading, handoff);
  }
  return { ...judge(reading, handoff === null ? null : taken), waitedMs: now() - started };
}

/**
 * THE JUDGE, pure: the first stage that failed is the red, and an order that `ceo` took and not the liaison is a DEGRADED pass naming `ceo`. `taken` is null when the entry is
 * still queued and the bound has not passed: the result is then `pending`, which only the tick's two-phase run ever sees.
 * An order that `ceo` took and not the liaison is never green, because the chairman's message was not dropped but the liaison did not take it.
 * @param reading the reading `sendSelftest` returned
 * @param taken whether the queued entry has left the queue, or null when that is not known yet
 */
export function judge(reading: SelftestReading, taken: boolean | null): Judgement {
  const stages = [listenStage(reading), queueStage(reading), seatStage(reading.line, taken), backStage(reading)];
  const failed = stages.find((stage) => stage.ok === false);
  const isDegraded = reading.line?.taker === FALLBACK_RECIPIENT;
  if (failed) return { result: "red", stage: failed.name, detail: failed.note, stages, degraded: isDegraded };
  if (stages.some((stage) => stage.ok === null)) return { result: "pending", stage: "seat", detail: stages.find((stage) => stage.ok === null)?.note ?? "", stages, degraded: isDegraded };
  const result = isDegraded ? "degraded" : "pass";
  return { result, stage: null, detail: isDegraded ? `the ${RECIPIENT} did not take it; ${FALLBACK_RECIPIENT} did (${reading.line?.refusals?.[0] ?? "no reason recorded"})` : "all four stages", stages, degraded: isDegraded };
}

function backStage({ line, recorded }: SelftestReading): Stage {
  const heard = recorded.some((message) => message.text === ACKNOWLEDGEMENT);
  const isAcknowledged = line !== null && line.ackRef !== undefined && heard;
  if (isAcknowledged) return { name: "back", ok: true, note: `the acknowledgement came back through the recorder (${line.ackRef})` };
  return { name: "back", ok: false, note: `the acknowledgement did not come back${line?.error ? `: ${line.error}` : ""}` };
}

function queueStage({ line, thrown }: SelftestReading): Stage {
  if (line === null) return { name: "queue", ok: false, note: `converse wrote no ledger line${thrown === null ? "" : `: ${thrown}`}` };
  if (line.verdict === "refused") return { name: "queue", ok: false, note: `neither ${RECIPIENT}'s queue nor ${FALLBACK_RECIPIENT}'s took it: ${present(line.refusals, "the refusals of a message no queue took").join(" | ")}` };
  if (line.verdict === "unverified") return { name: "queue", ok: false, note: `a queue said it held the message and its entry is not in the queue file: ${present(line.refusals, "the refusals of a message no queue took").join(" | ")}` };
  const how = line.delivery === "delivered" ? "typed into an idle seat" : `queued, handoff ${line.handoff}`;
  return { name: "queue", ok: true, note: `${line.taker} took it (${how})` };
}

function listenStage({ handled }: SelftestReading): Stage {
  return handled.action === "forward"
    ? { name: "listen", ok: true, note: "createInbound.handle forwarded the update" }
    : { name: "listen", ok: false, note: `createInbound.handle answered "${handled.action}"${handled.reason ? ` (${handled.reason})` : ""}, not forward` };
}

/**
 * The seat stage: whether the seat took the order, from the ledger line and whether the queued entry has left the queue.
 * @param line the ledger line `converse` wrote, or null
 * @param taken whether the queued entry has left the queue; null when that is not known yet
 * @param boundMs how long the entry had to leave the queue
 */
export function seatStage(line: SeatLine | null, taken: boolean | null, boundMs: number = TAKEN_WITHIN_MS): Stage {
  if (line?.delivery === "delivered") return { name: "seat", ok: true, note: `${line.taker} was between tasks and was typed into at once` };
  if (line?.delivery !== "queued") return { name: "seat", ok: null, note: "no queue took the order, so no seat could" };
  if (taken === true) return { name: "seat", ok: true, note: `the entry left ${line.taker}'s queue` };
  if (taken === false) return { name: "seat", ok: false, note: `entry ${line.handoff} was still in ${line.taker}'s queue after ${Math.round(boundMs / 1000)} s` };
  return { name: "seat", ok: null, note: `entry ${line.handoff} is waiting for ${line.taker} to take it` };
}

/**
 * Whether a queued entry has left the queue. An entry the file does not hold is TAKEN, so a queue file that cannot be read is an error and never "taken".
 * @param options the queue and the file it is read from
 * @param options.queue the queue port
 * @param options.queuePath the queue file, the port's own default when left out
 * @param handoff the id of the queued entry
 */
export function isEntryLeft({ queue, queuePath }: QueueLocation, handoff: LedgerLine["handoff"]): boolean {
  const path = queuePath ?? queue.defaultQueuePath?.();
  if (path === undefined) throw new Error("selftest: the queue port names no queue file to read back");
  return queue.readHandoffs(path).every((entry) => entry.id !== handoff);
}
