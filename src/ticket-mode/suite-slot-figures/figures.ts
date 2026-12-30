/** The figures of the suite slots (HEY-506), beside `atomaut_cores_*`, and the line for a run ended idle. PURE. No ticket key is in a label. */
import { NAMED_RUN } from "../../suite-slots/suite-slot-record/slot-folder.ts";
import { span } from "../../suite-slots/suite-slots-program.ts";
import type { Sample } from "../failure-alerts/remote-write.types.ts";
import type { HostSample } from "../host-pressure/sample.types.ts";
import { reserveOf } from "../jobserver/budget.ts";
import { SUITE_LEAST_CORES } from "../jobserver/waiting/suite-asks.ts";
import type { Look, ReadingTime, SlotReading, SlotsReading } from "./figures.types.ts";

const MS_PER_SECOND = 1000;
/** `stat` counts CPU in ticks of 10 ms. */
const TICKS_PER_SECOND = 100;

/** How many suites the cores of `host` hold at their least, beside its reserve. It is no limit: memory and pressure decide what starts (HEY-552). PURE. */
export const suitesHeld = (host: Pick<HostSample, "cores" | "totalBytes">): number => Math.max(1, Math.floor((host.cores - reserveOf(host).tokens) / SUITE_LEAST_CORES));

/**
 * The figures on `host` of a reading taken at `at`: how many suites its cores hold (`total`), the slots by their `numbers`, the `holders` of the held ones and the `waits` to start. The cores of a holder are what its
 * tree used since the `last` look, so a holder that look did not see has no figure yet; a free slot reads 0.
 */
export function slotSamples(host: string, { total, numbers, holders, waits }: SlotsReading, { at, last }: ReadingTime): Sample[] {
  const sample = (name: string, value: number, labels: Readonly<Record<string, string>> = {}): Sample => ({ labels: { __name__: name, host, ...labels }, value });
  const perSlot = numbers.map((slot) => {
    const holder = holders.find((each) => each.slot === slot);
    const labels = { slot: String(slot) };
    const seconds = sample("atomaut_suite_slot_held_seconds", holder === undefined ? 0 : Math.max(0, at - holder.since) / MS_PER_SECOND, labels);
    const cores = holder === undefined ? 0 : coresSince(holder, at, last);
    return cores === null ? [seconds] : [seconds, sample("atomaut_suite_slot_holder_cores", cores, labels)];
  });
  return [sample("atomaut_suite_slots_total", total), sample("atomaut_suite_slots_held", holders.length), sample("atomaut_suite_slot_waits", waits), ...perSlot.flat()];
}

/** The cores the tree of `holder` used between the `last` look and `at`, or null when that look did not see this holder. A sum that fell, as a process ended, reads 0. */
function coresSince(holder: SlotReading, at: number, last: Look | undefined): number | null {
  const before = last?.holders.find((each) => each.slot === holder.slot && each.pid === holder.pid && each.since === holder.since);
  if (last === undefined || before === undefined || at <= last.at) return null;
  return Math.max(0, holder.ticks - before.ticks) / TICKS_PER_SECOND / ((at - last.at) / MS_PER_SECOND);
}

/** The line the board logs, at error level, for a line of `idle-ends.log`: its `fields` are the time, the pid, the milliseconds held, the slot and the label. */
export function idleEndLine(fields: readonly string[]): string {
  const [heldMs, slot, label] = fields.slice(2);
  const held = slot === NAMED_RUN ? "a run of named test files stood idle and was ended after" : `a run held suite slot ${slot} idle and was ended after`;
  const where = slot === NAMED_RUN ? "" : " in it";
  return `suite-slots: ${held} ${span(Number(heldMs))}${where}: ${label} level=error`;
}
