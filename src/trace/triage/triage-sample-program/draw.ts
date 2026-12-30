/**
 * The seeded draw of manager wakes from the store, stratified by cause.
 */

import { createHash } from "node:crypto";

import { compareCodeUnits } from "../../../lib/code-unit-order.ts";
import type { TraceEvent } from "../../store.ts";
import { allocate } from "../triage-allocation.ts";
import type { KeyOf, RandomStep,SampleInput, TriageSample, WakeCost, WakeWindow } from "../triage-sample.types.ts";
import { NO_CAUSE } from "./wake-labels.ts";

/** The seats whose wakes would be routed through a small model. */
export const MANAGERS = ["ceo", "product-manager", "orchestrator"];

export const DEFAULT_SIZE = 100;

export const MS_PER_DAY = 86_400_000;

const UINT32 = 2 ** 32;

const SEED_BYTES = 4;

export const COST_DECIMALS = 4;

/** What a wake's cost is. A wake with no turn is `no turn`, never free; one with an unpriced turn is a FLOOR. */
export const COST = Object.freeze({ PRICED: "priced", FLOOR: "floor (a turn has no price)", UNPRICED: "not priced", NO_TURN: "no turn" });

const causeOf = (wake: TraceEvent): string => wake.cause ?? NO_CAUSE;

/**
 * Draw the sample.
 * @param input the events to draw from, the seed, the sample's size, the window and the strata to draw
 * @param input.events the store's events, whose manager wakes are the sample's population
 * @param input.seed the draw's seed: an unseeded draw cannot be reproduced
 * @param input.size the number of places in the sample
 * @param input.from the window's start, inclusive, epoch ms
 * @param input.to the window's end, exclusive, epoch ms
 * @param input.sessions whose wakes are the population
 * @param input.causes the causes to restrict the draw to; all of them when none is named
 */
export function drawTriageSample(input: SampleInput): TriageSample {
  const { strata, size, seed, population } = checked(input);
  const turnsOf = turnsByWake(input.events);
  const counts = new Map([...strata].map(([cause, wakes]) => [cause, wakes.length]));
  const quota = allocate(counts, size);
  const drawn = [...strata].flatMap(([cause, wakes]) => shuffled(wakes, `${seed}\t${cause}`, (wake) => wake.id).slice(0, quota.get(cause)));
  const rows = shuffled(drawn, `${seed}\torder`, (wake) => wake.id).map((wake, index) => ({
    wakeId: wake.id, n: index + 1, cause: causeOf(wake), causeKey: wake.causeKey, session: wake.session, cost: costOf(wake, turnsOf),
  }));
  const strataReport = [...strata].map(([cause, wakes]) => ({ cause, wakes: wakes.length, drawn: quota.get(cause) ?? 0 })).toSorted((a, b) => b.wakes - a.wakes || compareCodeUnits(a.cause, b.cause));
  return { rows, strata: strataReport, population, causes: input.causes ?? [] };
}

function checked({ events, seed, size = DEFAULT_SIZE, from, to, sessions = MANAGERS, causes = [] }: SampleInput) {
  if (typeof seed !== "string" || seed === "") throw new Error("a seed is required: an unseeded draw cannot be reproduced");
  if (!Number.isSafeInteger(size) || size < 1) throw new Error(`size must be a positive integer, got ${size}`);
  if (!(from < to)) throw new Error("the window is empty: `from` must be before `to`");
  const inWindow = managerWakes(events, { from, to, sessions });
  if (inWindow.length === 0) throw new Error("no manager wake in the window: there is nothing to draw, and an empty sample is not a sample of zero causes");
  const wakes = restrictedTo(inWindow, causes);
  const strata = strataOf(wakes);
  if (strata.size > size) throw new Error(`${strata.size} causes in the window and only ${size} places: a sample cannot show every cause`);
  return { strata, size, seed, population: wakes.length };
}

/**
 * @param wakes the manager wakes of the window
 * @param causes the cause names to keep, or none for all
 * @returns the wakes of the named causes, or all of them when none is named. A name no wake in the window carries is REFUSED: a typo would draw nothing, and an empty draw reads as a pass.
 */
function restrictedTo(wakes: TraceEvent[], causes: string[]): TraceEvent[] {
  const unknown = causes.filter((cause) => wakes.every((wake) => causeOf(wake) !== cause));
  if (unknown.length > 0) throw new Error(`no manager wake in the window has cause ${unknown.join(", ")}: a typo would draw nothing`);
  return causes.length === 0 ? wakes : wakes.filter((wake) => causes.includes(causeOf(wake)));
}

/**
 * @param events the store's events
 * @param options the window and the sessions to keep
 * @param options.from the window's start, inclusive, epoch ms
 * @param options.to the window's end, exclusive, epoch ms
 * @param options.sessions the sessions whose wakes are kept
 * @returns the manager wakes with `from <= at < to`, once per id
 */
function managerWakes(events: TraceEvent[], { from, to, sessions }: WakeWindow): TraceEvent[] {
  const wakes = events.filter((event) => event.kind === "wake" && sessions.includes(event.session) && event.at >= from && event.at < to);
  return new Map(wakes.map((wake) => [wake.id, wake])).values().toArray();
}

function strataOf(wakes: TraceEvent[]): Map<string, TraceEvent[]> {
  const strata: Map<string, TraceEvent[]> = new Map();
  for (const wake of wakes) strata.set(causeOf(wake), [...(strata.get(causeOf(wake)) ?? []), wake]);
  return strata;
}

/**
 * @param events the store's events
 * @returns turns by the wake id they carry
 */
function turnsByWake(events: TraceEvent[]): Map<string, TraceEvent[]> {
  const byWake: Map<string, TraceEvent[]> = new Map();
  for (const event of events) {
    if (event.kind !== "turn" || !event.wakeId) continue;
    byWake.set(event.wakeId, [...(byWake.get(event.wakeId) ?? []), event]);
  }
  return byWake;
}

/**
 * The cost of one wake: every turn of the wake's own session that carries its id, sidechains included (a subagent's turn is the wake's spend), summed.
 * @param wake the wake whose cost is summed
 * @param turnsOf by wake id
 */
function costOf(wake: TraceEvent, turnsOf: Map<string, TraceEvent[]>): WakeCost {
  const turns = (turnsOf.get(wake.id) ?? []).filter((turn) => turn.session === wake.session);
  if (turns.length === 0) return { usd: null, state: COST.NO_TURN, turns: 0 };
  const priced = turns.filter((turn) => typeof turn.costUsd === "number");
  if (priced.length === 0) return { usd: null, state: COST.UNPRICED, turns: turns.length };
  const usd = Number(priced.reduce((sum, turn) => sum + (turn.costUsd as number), 0).toFixed(COST_DECIMALS));
  return { usd, state: priced.length === turns.length ? COST.PRICED : COST.FLOOR, turns: turns.length };
}

/**
 * A seeded shuffle that does not depend on the order the input arrived in: the items are sorted by `keyOf` first, so a store read in another order draws the same.
 * @param items the items to shuffle
 * @param seed the text the shuffle is seeded from
 * @param keyOf the text each item is sorted by before the shuffle
 */
function shuffled<T>(items: T[], seed: string, keyOf: KeyOf<T>): T[] {
  const next = generatorFor(seed);
  let out = items.toSorted((a, b) => compareCodeUnits(keyOf(a), keyOf(b)));
  for (let last = out.length - 1; last > 0; last--) {
    const swap = Math.floor(next() * (last + 1));
    out = out.with(last, out[swap]).with(swap, out[last]);
  }
  return out;
}

/**
 * A small deterministic generator (mulberry32), seeded from a hash so that any string is a seed and a seed of `4074` and one of `4075` are unrelated streams.
 * @param seed the text the generator's state is hashed from
 * @returns uniform in [0, 1)
 */
function generatorFor(seed: string): RandomStep {
  let state = createHash("sha256").update(seed).digest().readUIntBE(0, SEED_BYTES);
  return () => {
    state = (state + 0x6d_2b_79_f5) % UINT32;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return (((mixed ^ (mixed >>> 14)) >>> 0)) / UINT32;
  };
}
