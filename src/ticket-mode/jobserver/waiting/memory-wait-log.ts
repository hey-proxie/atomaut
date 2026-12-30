// @ts-check
/**
 * What the board's log says of a wait for memory (HEY-615): one line when an ask is first seen to wait for it, with what it needs and what holds the rest, and one when that ask stops waiting, with how long it was.
 * Nothing is said on the looks between, nor of an ask that is not short of memory. One short of cores and of memory at once waits for both, and is said. A command is named by its lease's name only.
 */
import { serviceMemory, unleasedServices } from "../../host-pressure/resource-use/services.ts";
import { floorOf } from "../booking/floor.ts";
import { freeMemory, heldToGrowBack, unusedBooked } from "../booking/ledger.ts";
import { gigabytes, isNamingNeed, isShortOfMemoryWords, leasableMemory } from "../budget.ts";
import type { Waiter } from "../desk.types.ts";
import type { Ledger, Look } from "../index.types.ts";
import { holderWords } from "../resizing/elastic.ts";
import type { WaitEnding, WaitLogSeams, WaitLook } from "./memory-wait-log.types.ts";
import { minutesWords } from "./waiting.ts";

export class MemoryWaitLog {
  readonly #seams: WaitLogSeams;
  readonly #since = new Map<Waiter, number>();

  /** A log that writes through `seams`. */
  constructor(seams: WaitLogSeams) {
    this.#seams = seams;
  }

  /** Say that `waiter` waits for memory, with its `neededBytes` and what a `look` shows holds the rest, when this is the first look that finds it so: by the words of its `shortage`, or because `isShort` of memory whatever they name first. */
  looked({ waiter, shortage, isShort, neededBytes, look }: WaitLook): void {
    if (this.#since.has(waiter)) return;
    const reason = shortage();
    if (reason === null) return;
    const isNamed = isShortOfMemoryWords(reason);
    if (!isNamed && !isShort()) return;
    this.#since.set(waiter, this.#seams.now());
    this.#seams.log(`jobserver: ${named(waiter)} ${reason}${isNamed ? "" : ", and for memory"}${needWords(reason, neededBytes())}${heldWords(look())}`);
  }

  /** Say how long `waiter` waited, and its `ending`, when its wait for memory was said. */
  ended(waiter: Waiter, ending: WaitEnding): void {
    const since = this.#since.get(waiter);
    if (since === undefined) return;
    this.#since.delete(waiter);
    this.#seams.log(`jobserver: ${named(waiter)} waited ${minutesWords(this.#seams.now() - since)} since it was first short of memory: ${ending}`);
  }
}

/** How a wait ended that was not withdrawn: by the lease of `ledger` that its ask `resumes`, or that of the process of its `ask` that it waits `below`, which is over when that is gone, or else granted. PURE. */
export function endingOf({ resumes, below, ask }: Waiter, ledger: Ledger): WaitEnding {
  if (resumes === undefined && below !== true) return "granted";
  const isLeaseThere = ledger.some((lease) => (resumes === undefined ? lease.pid === ask.pid && lease.detached !== true : lease.id === resumes.id));
  return isLeaseThere ? "granted" : "over with its lease";
}

/** What is said of the `neededBytes` of an ask, when its `reason` does not say them already and it books anything. PURE. */
const needWords = (reason: string, neededBytes: number): string => (neededBytes === 0 || isNamingNeed(reason) ? "" : `; it needs ${gigabytes(neededBytes)}`);

/** The ask of `waiter` by its name and who made it. PURE. */
const named = (waiter: Waiter): string => `"${waiter.ask.name}" (${holderWords({ unit: waiter.asker.unit, ...(waiter.service !== null && { service: waiter.service }) })})`;

/** What may be leased on `look` and what holds the rest of what is available; nothing for a host that cannot be read. PURE. */
function heldWords(look: Look): string {
  const { sample, ledger, runCores } = look;
  if ("unavailable" in sample) return "";
  const leasable = leasableMemory({ sample, state: null, ledger, runCores });
  const services = serviceMemory(unleasedServices(ledger, sample.services));
  const shortWork = Math.max(0, freeMemory(ledger, sample) - leasable);
  return `, ${gigabytes(leasable)} may be leased of ${gigabytes(sample.availableBytes)} available: floor ${gigabytes(floorOf(sample))}, ${gigabytes(unusedBooked(ledger, sample))} booked by running leases and not used, ${gigabytes(heldToGrowBack(ledger))} held for a booking to grow back, ${gigabytes(services)} for services outside runs, ${gigabytes(shortWork)} for short work`;
}
