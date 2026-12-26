/**
 * The detector of A11-364's check (HEY-50): a stall in starting, a period in which queued runs could start, slots were free and nothing started. It counts by `noStartForMs`, the watchdog's own count (HEY-49), so the board's
 * record and the watchdog cannot disagree on what a stall is.
 */
import { noStartForMs } from "../instance-health/no-start.ts";
import type { SpanInput } from "./checks.types.ts";
import type { Holding } from "./record.types.ts";

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

/**
 * The stall in starting at the reading, from the figures `runs` gives at the time `at`, as the one thing holding, or nothing. Its start is the later of the last start and the moment a run became startable (`at` less `noStartForMs`), and the id carries it, so
 * that a start ends the span even when other runs stay startable: the next stall has another start, so another id. No uptime is passed: `startableForMs` is this instance's own count, so a span cannot begin before the
 * instance that saw it. PURE.
 */
export function stallNow({ runs, at }: Pick<SpanInput, "runs" | "at">): Holding[] {
  const figures = runs();
  const ms = noStartForMs(figures);
  if (ms === null || !Number.isFinite(ms)) return [];
  const since = at - ms;
  const label = `${plural(figures.startable, "queued run could", "queued runs could")} start, ${plural(figures.freeSlots, "slot", "slots")} free`;
  return [{ id: `stall from ${new Date(since).toISOString()}`, label, since }];
}
