// @ts-check
/**
 * What `budget run` tells a reviewer of a command that had no scope of its own (HEY-610): the review's scope holds it, so the kernel's counts in that scope's `memory.events` say whether it was stopped for memory.
 *
 * KNOWN LIMIT: the counts are the scope's, so a command that fails on its own while another of the review is stopped is told it was stopped too.
 */
import { gigabytes } from "../jobserver/budget.ts";
import type { MemoryKills, ReviewEnd } from "./review-cap.types.ts";

/** The counts in `events`, the text of a `memory.events` file, or null when there is none. PURE. */
export function memoryKillsOf(events: string | null): MemoryKills | null {
  const count = (name: string): string | undefined => new RegExp(String.raw`^${name} (\d+)$`, "m").exec(events ?? "")?.[1];
  const [oom, killed] = [count("oom"), count("oom_kill")];
  return oom === undefined || killed === undefined ? null : { oom: Number(oom), killed: Number(killed) };
}

/** The cap in `text`, the text of a `memory.max` file, or null for none. PURE. */
export function capBytesOf(text: string | null): number | null {
  const bytes = Number(text?.trim() || NaN);
  return Number.isFinite(bytes) ? bytes : null;
}

/** Whether a process of the review was killed for memory while the command ran: its count of kills `after` it is over the one `before`. PURE. */
export const wasKilledIn = ({ before, after }: ReviewEnd): boolean => before !== null && after !== null && after.killed > before.killed;

/** The line for the command `name` that failed while a process of its review was killed for memory: at the review's cap of `capBytes`, of which its lease adds `leaseBytes`, or by a host out of memory, which reaches no limit, as the counts `before` and `after` show. PURE. */
export function reviewStopWords(name: string, { before, after, capBytes, leaseBytes }: ReviewEnd): string {
  if (before !== null && after !== null && after.oom === before.oom) return `budget: ${name} was stopped by the kernel (exit code 137): the host was out of memory`;
  const lease = leaseBytes === null ? "" : `, ${gigabytes(leaseBytes)} of it for this command`;
  return `budget: ${name} was stopped for memory (exit code 137): this review is held to ${gigabytes(capBytes)}${lease}`;
}
