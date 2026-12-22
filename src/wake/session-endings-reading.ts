/**
 * Split out of `src/wake/session-endings.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: WAKE_TTL_MS, deliverHandoffs, endedSessions, escalatedKeys, sparePathsFrom. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { type CheckoutDeps } from "./reviewer-tokens-and-checkouts.ts";
import { deliver } from "./fyi-queue.ts";
import { type OrderClock } from "./fyi-delivery-and-limits.ts";
import { ESCALATED, RESET, dropHandoffs, ledgerKeyOf } from "./seat-reset.ts";
import { defaultRun } from "./exit-and-limits.ts";
import { HANDOFF_BATCH_BYTES, handoffBatches } from "../ticket-mode/seat-prompt/handoff-batch.ts";

/**
 * WHICH LABELS ARE KNOWN TO HAVE ENDED, and when -- the signal this row names: a TORN-DOWN INSTANCE'S RECORD.
 * `cycles` is the spare ledger (one line per engineer instance {@link endFinishedSpares} closed) and `endings` is
 * the reviewer ledger; each is written by the teardown at the moment it closes a workspace, so a line is a fact
 * that the instance existed and was ended on purpose. It costs two local file reads and NO API call.
 *
 * A LABEL THAT STARTED AGAIN IS NOT ENDED. Spare labels are reused (`nextSpareLabel`), and `registries` hold what
 * each start path has registered and not yet ended: an entry stamped at or after the ending is a later instance
 * under the same name, and the label leaves the map. (`registerSpawn` stamps a failed cycle and the new entry with
 * the same `now`, which is why the comparison is `>=`.)
 *
 * WHAT IS NOT IN THE MAP, ON PURPOSE: a label that was never started (`reviewer-<n>` before the gate starts it),
 * and one registered and then missing with no ending -- closed by hand or crashed, which is a failed cycle for
 * the ledger to say and not a fact this function may act on.
 *
 *
 * @returns label -> when its latest ending was recorded (ms)
 */
export function endedSessions({ cycles, endings, registries }: {
        cycles: { role: string; at: number; }[]; endings: { session: string; at: string; }[];
        registries: Record<string, { spawnedAt: number; }>[];
    }): Map<string, number> {
  const ended: Map<string, number> = new Map();
  const note = (label: unknown, at: number) => {
    if (typeof label !== "string" || label === "?" || !Number.isFinite(at)) return;
    if (at > (ended.get(label) ?? -Infinity)) ended.set(label, at);
  };
  for (const cycle of cycles) note(cycle.role, Number(cycle.at));
  for (const ending of endings) note(ending.session, Date.parse(ending.at));
  for (const registry of registries) {
    Object.entries(registry).forEach(([label, started]) => {
      if (started.spawnedAt >= (ended.get(label) ?? Infinity)) ended.delete(label);
    });
  }
  return ended;
}

/**
 * Deliver what is queued, drop what landed, and say which sessions are now busy.
 *
 * REUSES `deliver` WHOLE, AND `record` IS THE SEAM THAT MAKES THAT HONEST. `deliver` calls `record` only
 * after herdr has accepted the prompt -- it is the ledger hook -- so passing a collector instead of the
 * ledger writer gets exactly the ids that landed, with the report-before-record rule already applied and
 * no second copy of the route/clear/prompt loop to drift from the first.
 *
 * NO LEDGER AND NO `counts`: an authored order has no causeKey to dedupe on and no cause that can stay
 * true after it is answered, so `undelivered` and `MAX_DELIVERIES` would both be answering a question
 * nobody is asking here. See {@link handoffId}.
 *
 *
 *
 *
 * @param handoffs the queued handoffs, each with its id, session and prompt
 * @param agents the seats, each with its label and live status
 * @param roster the org's roster of seats
 * @param [deps] `goneSeats` is `deliver`'s (#3568), passed straight through; `clock` is
 *   `deliver`'s last-order record (#3440), passed straight through; `sleep` is `deliver`'s clear settle,
 *   passed straight through (#2546); `contextRoot` is `deliver`'s compact-check transcript root, the same way (#2688);
 *   `checkout` is the seam a live reviewer's re-point reads, the same way (#3031: a handoff now reaches one);
 *   `session` is the herdr session the seat is cleared and prompted in, `deliver`'s, `org` by default (HEY-103)
 * @param deps.run how herdr commands run, `deliver`'s seam, defaulted to the real run
 * @param deps.queuePath the handoff queue's path, from which the delivered IDs are dropped
 * @param deps.drop how the delivered IDs leave the queue, defaulted to `dropHandoffs`
 * @param deps.now the instant the batches are made at, in epoch milliseconds
 * @param deps.budget how many bytes a batch may carry
 * @param deps.unavailable the seam that says why a seat's label is unavailable, `deliver`'s
 * @param deps.sleep `deliver`'s clear settle, passed straight through (#2546)
 * @param deps.contextRoot `deliver`'s compact-check transcript root, the same way (#2688)
 * @param deps.checkout the seam a live reviewer's re-point reads, the same way (#3031: a handoff now reaches one)
 * @param deps.clock `deliver`'s last-order record (#3440), passed straight through
 * @param deps.goneSeats `deliver`'s gone seats (#3568), passed straight through
 * @param deps.session the herdr session the seat is cleared and prompted in, `deliver`'s, `org` by default (HEY-103)
 * @returns `ids` is every
 *   order a delivery CARRIED, which is what the caller subtracts before calling anything still stale; `settled` and `goneSeats` are `deliver`'s (#3568)
 */
export function deliverHandoffs(handoffs: { id: string; session: string; prompt: string; queuedAt?: number; decision?: boolean; }[], agents: { label: string; status: string; }[], roster: string[],
  { run = defaultRun, queuePath, drop = dropHandoffs, now = Date.now(),
    budget = HANDOFF_BATCH_BYTES, unavailable, sleep, contextRoot, checkout, clock, goneSeats, session }: {
          run?: (args: string[]) => string; queuePath?: string; drop?: typeof dropHandoffs;
          now?: number; budget?: number; unavailable?: (label: string) => string | null;
          sleep?: (ms: number) => void; contextRoot?: string; checkout?: CheckoutDeps; clock?: OrderClock;
          goneSeats?: ReadonlyMap<string, string>; session?: string;
      } = {}): { sent: string[]; refused: string[]; settled: string[]; goneSeats: Map<string, string>; ids: string[]; busied: Set<string>; } {
  const batches = handoffBatches(handoffs, { now, budget, roster });
  const landed: string[] = [];
  const { sent, refused, settled, goneSeats: gone } = deliver(batches, agents, roster,
    { run, record: (key) => landed.push(key), unavailable, sleep, contextRoot, checkout, clock, goneSeats, session });
  // THE BATCH IS WHAT WAS ACCEPTED; THE IDS ARE WHAT IT COVERED. `record` fires on the causeKey, because
  // that is the seam `deliver` offers, so the ids to retire come back through the batch that carried
  // them -- and a batch nobody accepted retires nothing, which is the assertion this whole queue is for.
  const done = new Set(landed);
  const delivered = batches.filter((b) => done.has(b.causeKey));
  const ids = delivered.flatMap((b) => b.ids);
  if (queuePath) drop(queuePath, ids);
  return { sent, refused, settled, goneSeats: gone, ids, busied: new Set(delivered.map((b) => b.session)) };
}

/**
 * HOW LONG A WAKE COUNTS FOR. After this, a cause still true is asked again.
 *
 * THE LEDGER RECORDED "I SENT A PROMPT", NOT "THE WORK GOT DONE", AND THAT IS WHY THE ORG KEPT GOING
 * QUIET WITH WORK IN FRONT OF IT. Every wake was one-shot and permanent: the moment an agent was prompted
 * about a row, that key was spent for ever, so an agent that then failed, stalled, ran out of context or
 * simply did not claim left the row stranded and nothing ever offered it again.
 *
 * Measured 2026-09-18: rows #1433 and #1435 Ready and unclaimed, zero open pull requests, all eight
 * sessions idle, the gate emitting both orders correctly -- and the tick exiting QUIET, because
 * `engineers/ready-row-unclaimed/1433` and `/1435` were already in the ledger from the night before.
 *
 * I built that deliberately and wrote the justification into this file -- *"a ledger keyed on anything
 * this script chose would re-wake every tick"* -- which is true, and I solved it by never re-waking at
 * all. The answer is a WINDOW, not a choice between spam and silence.
 *
 * TWENTY MINUTES, and the number comes from the org's own liveness rule rather than from taste.
 * `product-manager.md` measures a claim as live "while its branch has a push or its row has a comment
 * from the claimant in the last four hours"; four hours is the right patience for work already begun and
 * far too long for work never begun -- a row nobody claimed sits idle for that whole window with
 * engineers free. Twenty minutes is ten ticks: long enough that an agent reading a brief and claiming a
 * row is never interrupted, short enough that a wake which did not stick costs one idle engineer twenty
 * minutes rather than a night.
 *
 * HOW MUCH OF WHAT THIS WINDOW RE-HANDS IS REDUNDANT -- a READING AT A MOMENT, re-run before quoting (#2280).
 * DEFINITION: a delivery is REDUNDANT when the same causeKey (which carries the PR head, so "the same
 * subject at the same commit") was already delivered to the same addressee -- the recorded recipient for a
 * pool order, else the key's first segment. It is a DEFECT only when the earlier delivery was younger than
 * this window (or `JUDGMENT_TTL_MS` for a judgment cause); a re-ask AFTER it is this window working.
 * MEASURED 2026-09-24T11:16Z at 65eb7e978, over the whole `wake-ledger` (2026-09-18T07:23Z onward, 1,184
 * dated deliveries, across eleven addressees -- nine named in the comment, plus `worker-4` and `worker-5`,
 * one delivery each, 0 redundant, pool orders whose recorded recipient is not the key's first segment):
 * 454 redundant, of which 447 are re-asks after the window and 7 are inside it. The 7:
 * five on 2026-09-18 before `JUDGMENT_TTL_MS` shipped, two on 2026-09-19 13:24Z one second apart in
 * lockstep (two wake processes over one ledger; cause not established). None since. The 506-of-1,046
 * reported for #2280 was NOT reproduced: 422 of the first 1,046 deliveries. `wake-rehand.test.ts` pins the
 * composed path against the seven.
 */
export const WAKE_TTL_MS = 20 * 60 * 1000;

/**
 * The causeKeys already escalated IN THEIR CURRENT RUN, and so not to be labelled again (#2462).
 *
 * Removing the escalation label is the act of clearing (`escalateStuck`), and the gate read it as nothing: the count
 * that tripped the breaker is still at the cap and the cause is still emitted, so the next tick labelled the row
 * again. Measured 2026-09-25: #2451, #2258 and #2223 were re-labelled 28 s, 27 s and 26 s after a person removed
 * the label. The state after removal is exactly the state before it, so the only thing that can tell the two
 * apart is a record that the first escalation happened.
 *
 * A RUN ENDS THE MARK. A `RESET` (`endedRuns`: the cause stopped being emitted) removes it, and so does any
 * ordinary delivery line after it -- a key at the cap is not delivered, so a delivery means the run began again.
 * A CHANGED causeKey is a different key and was never marked, which is the whole "until the cause changes" of it.
 */
export function escalatedKeys(path: string, read: (p: any, enc: any) => any = readFileSync): Set<string> {
  const escalated: Set<string> = new Set();
  let raw;
  try {
    raw = String(read(path, "utf8"));
  } catch (err) {
    if ((err as any)?.code === "ENOENT") return escalated;
    throw err;
  }
  for (const line of raw.split("\n")) {
    const tab = line.trim().indexOf("\t");
    if (tab < 0) continue;
    const key = ledgerKeyOf(line.trim().slice(tab + 1));
    if (key.startsWith(`${ESCALATED}\t`)) escalated.add(key.slice(ESCALATED.length + 1));
    else if (key.startsWith(`${RESET}\t`)) escalated.delete(key.slice(RESET.length + 1));
    else escalated.delete(key);
  }
  return escalated;
}

/** Where the instance registry and the cycle ledger live: beside the delivery ledger, with the org's other state. */
export function sparePathsFrom(ledgerPath: string) {
  return { registry: `${dirname(ledgerPath)}/spare-instances.json`, cycles: `${dirname(ledgerPath)}/spare-cycles` };
}
