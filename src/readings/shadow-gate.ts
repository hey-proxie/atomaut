// @ts-check
/**
 * This file makes no network call of its own, ever, and it has no write call: it never writes a state file, a ledger, a marker or the handoff queue.
 */
import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { stateEntryPath } from "../host/host-config.ts";
import type { AnswerEachTickInput, CompareBothGatesInput, Order, OrderDifference, RefuseLiveStateDirectoryOptions, ShadowRunInput, SimulateCutoverInput } from "./shadow-gate.types.ts";

/**
 * Decision 5's live state directory -- the ONE directory this instrument must never operate against,
 * whether named directly or reached through a symlink. It is THE HOST'S `stateDir` (#2799), and a host that declares none
 * gets `~/.cache/atomaut`; decision 5's reading 1 measured the live directory -- then `~/.cache/a11ign` -- at 13 state entries, all under this one path.
 */
export const LIVE_STATE_DIR = stateEntryPath("");

/**
 * Every file directly under `directory`, by name, with its bytes -- so a caller can prove a run touched none of
 * them by snapshotting before and after and comparing. Not recursive: every state entry decision 5 names
 * (`wake-ledger`, `prompt-session-handoffs`, `claim-stalls.json`, ...) sits directly in the directory.
 * @param directory the directory to read
 * @returns the bytes of each file, by file name
 */
export function stateSnapshot(directory: string): Record<string, string> {
  const snapshot: Record<string, string> = {};
  for (const name of readdirSync(directory)) {
    const full = join(directory, name);
    if (statSync(full).isFile()) snapshot[name] = readFileSync(full, "utf8");
  }
  return snapshot;
}

/**
 * The read-only mode: both gates fed the SAME reads and the SAME copy of the state directory for one tick, so the shadow adds no GitHub calls of its own;
 * `liveGate` and `candidateGate` are the only things that read anything. Both gates are parameters, not `decide()` imported, because the candidate gate does not exist yet,
 * and this lets the instrument be rehearsed on fixtures today.
 * @param options the ticks, the two gates and the state directories
 * @param options.ticks each tick number with the reads it took
 * @param options.liveGate the gate the live tick runs
 * @param options.candidateGate the extracted gate, read beside the live one
 * @param options.stateDir the copy of the state directory both gates may read
 * @param options.liveStateDir the live state directory, which this refuses
 * @param options.realpath the path resolver, the real one by default
 */
export function shadowRun({ ticks, liveGate, candidateGate, stateDir, liveStateDir, realpath }: ShadowRunInput) {
  refuseLiveStateDirectory(stateDir, { liveStateDir, realpath });
  const perTick = ticks.map(({ tick, reads }) => compareBothGates({ tick, reads, liveGate, candidateGate, stateDir }));
  const differences = perTick.flatMap((t) => t.differences.map((d) => ({ tick: t.tick, ...d })));
  return { perTick, differences, firstDifference: differences[0] ?? null };
}

function compareBothGates({ tick, reads, liveGate, candidateGate, stateDir }: CompareBothGatesInput) {
  const live = liveGate(reads, stateDir);
  const candidate = candidateGate(reads, stateDir);
  return { tick, live, candidate, differences: diffOrders(live, candidate) };
}

/**
 * Two order arrays for ONE tick, compared by `causeKey`, the identity `wake.ts`'s `undelivered()` dedupes by and the ledger keys on, so a difference here is one a real delivery would also see.
 * An order present on only one side, or present on both with any other field different, is a difference; the same orders in a different array order are not.
 * A difference is a defect until it is explained.
 * @param liveOrders the orders the live gate produced for the tick
 * @param candidateOrders the orders the candidate gate produced for the tick
 */
export function diffOrders(liveOrders: Order[], candidateOrders: Order[]): OrderDifference[] {
  const live = new Map(liveOrders.map((order) => [order.causeKey, order]));
  const candidate = new Map(candidateOrders.map((order) => [order.causeKey, order]));
  const causeKeys = new Set([...live.keys(), ...candidate.keys()]);
  const differences: OrderDifference[] = [];
  for (const causeKey of causeKeys) {
    const difference = { causeKey, live: live.get(causeKey) ?? null, candidate: candidate.get(causeKey) ?? null };
    if (JSON.stringify(difference.live) !== JSON.stringify(difference.candidate)) differences.push(difference);
  }
  return differences;
}

/**
 * REFUSES before any read: `directory` (or a symlink chain from it) must not resolve to the live state directory. Throws rather than returning a verdict, because every caller has
 * exactly one thing to do with a positive answer -- stop. Both `shadowRun` and `simulateCutover` call it first, before either gate runs, so a caller who points this at the
 * live directory learns that before a single tick's reads are touched.
 * @param directory the state directory the run would use
 * @param options the live directory and the path resolver, both optional
 * @param options.liveStateDir the live state directory, by default the host's
 * @param options.realpath the path resolver, the real one by default
 */
export function refuseLiveStateDirectory(directory: string, { liveStateDir: liveStateDirectory = LIVE_STATE_DIR, realpath = realpathSync }: RefuseLiveStateDirectoryOptions = {}) {
  const resolvedDirectory = resolvedOrLiteral(directory, realpath);
  const resolvedLive = resolvedOrLiteral(liveStateDirectory, realpath);
  if (resolvedDirectory === resolvedLive) {
    throw new Error(`REFUSING: ${directory} resolves to the live state directory (${liveStateDirectory}). `
      + "The shadow instrument operates only on a COPY, never the live directory or a symlink to it "
      + "(ADR 0040 decision 5).");
  }
}

/**
 * `directory`'s resolved real path, or its plain resolved path when it does not exist. A directory that is not there yet cannot be a symlink to the live one, but a literal
 * path match must still be caught before anything is created, so absence falls back to the normalised path rather than throwing.
 * @param directory the directory to resolve
 * @param realpath the path resolver
 */
function resolvedOrLiteral(directory: string, realpath: typeof realpathSync) {
  try {
    return realpath(directory);
  } catch {
    return resolve(directory);
  }
}

/**
 * The second mode: a recorded sequence of ticks replayed across a simulated cut-over on a COPY of the state. `oldGate` answers every tick before `cutAtTick`, and
 * `newGate` answers it and every tick after; the cut is a swap between ticks, so each tick is answered by exactly one gate. The result says which ticks were covered
 * and which were skipped. It delivers nothing: delivery is `wake.ts`'s job, out of scope for a read-only rehearsal instrument.
 * @param options the ticks, the cut and the two gates
 * @param options.ticks each tick number with the reads it took
 * @param options.cutAtTick the first tick answered by the new gate
 * @param options.oldGate the gate that answers the ticks before the cut
 * @param options.newGate the gate that answers the cut tick and every tick after
 * @param options.stateDir the copy of the state directory both gates may read
 * @param options.liveStateDir the live state directory, which this refuses
 * @param options.realpath the path resolver, the real one by default
 */
export function simulateCutover({ ticks, cutAtTick, oldGate, newGate, stateDir, liveStateDir, realpath }: SimulateCutoverInput) {
  refuseLiveStateDirectory(stateDir, { liveStateDir, realpath });
  const perTick = answerEachTick({ ticks, cutAtTick, oldGate, newGate, stateDir });
  const ticksCovered = perTick.map((t) => t.tick);
  const skippedTicks = ticks.map((t) => t.tick).filter((tick) => !ticksCovered.includes(tick));
  const allOrders = perTick.flatMap((t) => t.orders);
  return { perTick, ticksCovered, skippedTicks, allOrders };
}

function answerEachTick({ ticks, cutAtTick, oldGate, newGate, stateDir }: AnswerEachTickInput) {
  return ticks.map(({ tick, reads }) => {
    const isAcrossCut = tick >= cutAtTick;
    const gate = isAcrossCut ? newGate : oldGate;
    return { tick, gate: isAcrossCut ? "new" : "old", orders: gate(reads, stateDir) };
  });
}
