// @ts-check
/**
 * The board holds a review's scope to a memory cap (HEY-610): {@link REVIEW_BASE_BYTES} and no swap, plus what each lease held in it allows. A reviewer's sandbox cannot start a scope, so no command of a review has a
 * cap of its own, and on 2026-12-30 one review took 19.1 GB and the host ran out of memory. A command that outgrows the cap is stopped inside the scope, and the review carries on.
 *
 * A CAP IS NEVER LOWERED UNDER WHAT THE SCOPE HOLDS: it would kill the review for memory that is about to be freed, so the old cap stays until a later look. Nor is one lowered before the commands that
 * run have told a restarted board of their leases.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import type { SliceDirectory } from "../host-pressure/host-readings/run-processes.types.ts";
import type { Ledger } from "../jobserver/index.types.ts";
import { capScopeArguments } from "../run-scope/scope.ts";
import type { CapLook, CapSeams, ScopeMemory, WantedCap } from "./review-cap.types.ts";
import { isReviewScope, REVIEW_BASE_BYTES } from "./review-scope.ts";

/** The kernel holds `memory.max` in whole pages, so a cap that is not one would read as changed at every look. */
const PAGE_BYTES = 4096;

/**
 * What the scope of the review `unit` is held to: `baseBytes` and, for each of `leases` held in it, what its command is allowed, which its booking may be under. A lease with a scope of its own holds nothing
 * in the review's. PURE.
 */
export function reviewCapBytes(leases: Ledger, unit: string, baseBytes: number = REVIEW_BASE_BYTES): number {
  const held = leases.filter((lease) => lease.unit === unit && lease.scope === undefined);
  const bytes = held.reduce((all, lease) => all + (lease.allowedBytes ?? lease.memoryBytes), baseBytes);
  return Math.floor(bytes / PAGE_BYTES) * PAGE_BYTES;
}

/** Whether a scope that shows `capBytes`, and `isSwapless`, is held to `wanted` already. PURE. */
const isHeldTo = ({ capBytes, isSwapless }: ScopeMemory, wanted: number): boolean => capBytes === wanted && isSwapless;

/** This machine's reads and writes of the caps, for the runs' slice at `sliceDirectory`, through the user manager that `busctl` calls, saying what could not be written to `log`. */
export const liveCapSeams = (sliceDirectory: SliceDirectory, busctl: CapSeams["busctl"], log: CapSeams["log"]): CapSeams => ({ sliceDir: sliceDirectory, read: (path) => readFile(path, "utf8"), busctl, log });

/** Writes the caps of the reviews' scopes, one look after another, so that the newest ledger is written last. */
export class ReviewCaps {
  readonly #seams: CapSeams;
  readonly #refused = new Set<string>();
  #last: Promise<void> = Promise.resolve();

  constructor(seams: CapSeams) {
    this.#seams = seams;
  }

  /** Bring the cap of each review scope of `look` to what its leases allow. It never rejects. */
  apply(look: CapLook): Promise<void> {
    this.#last = this.#applyAfter(this.#last, look);
    return this.#last;
  }

  async #applyAfter(before: Promise<void>, look: CapLook): Promise<void> {
    await before;
    await this.#applyAll(look);
  }

  async #applyAll({ scopes, leases, isSettled }: CapLook): Promise<void> {
    const reviews = scopes.filter((each) => isReviewScope(each.scope));
    for (const { scope, unit } of reviews) {
      const applied = await attemptAsync(() => this.#applyOne(scope, { wanted: reviewCapBytes(leases, unit, this.#seams.baseBytes), isSettled }));
      if (!applied.ok) await this.#refusedWrite(scope, applied.error);
    }
  }

  async #applyOne(scope: string, { wanted, isSettled }: WantedCap): Promise<void> {
    const found = await this.#memoryOf(scope);
    if (found === null || isHeldTo(found, wanted)) return;
    if (wanted < found.capBytes && !(isSettled && (await this.#heldBytes(scope)) <= wanted)) return;
    await this.#seams.busctl(capScopeArguments(scope, wanted));
    this.#refused.delete(scope);
  }

  /** The cap `scope` has now, and whether it may not swap; null for a scope that is gone or cannot be read. */
  async #memoryOf(scope: string): Promise<ScopeMemory | null> {
    const cap = await attemptAsync(() => this.#read(scope, "memory.max"));
    if (!cap.ok) return null;
    const swap = await attemptAsync(() => this.#read(scope, "memory.swap.max"));
    const text = cap.value.trim();
    return { capBytes: text === "max" ? Infinity : Number(text), isSwapless: !swap.ok || swap.value.trim() === "0" };
  }

  /** What `scope` holds that no reclaim frees: its anonymous and shared memory. */
  async #heldBytes(scope: string): Promise<number> {
    const stat = await this.#read(scope, "memory.stat");
    const figure = (name: string): number => Number(new RegExp(String.raw`^${name} (\d+)$`, "m").exec(stat)?.[1] ?? NaN);
    return figure("anon") + figure("shmem");
  }

  async #read(scope: string, file: string): Promise<string> {
    const slice = await this.#seams.sliceDir();
    if (slice === null) throw new Error("the runs' slice has no cgroup");
    return this.#seams.read(join(slice, scope, file));
  }

  /** Say, once while it lasts, that the cap of `scope` cannot be written for `error`; a scope that is gone has no cap to write. */
  async #refusedWrite(scope: string, error: unknown): Promise<void> {
    if (this.#refused.has(scope) || (await this.#memoryOf(scope)) === null) return;
    this.#refused.add(scope);
    this.#seams.log(`jobserver: the memory cap of the review's scope ${scope} cannot be written: ${messageOf(error).split("\n", 1)[0]}`);
  }
}
