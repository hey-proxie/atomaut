/**
 * The journal `repeating-lines.test.ts` and `repeating-lines.e2e.test.ts` read, and the gate run as a process over it.
 */
import type { JournalOptions, TickLines } from "./repeating-lines.test.support.types.ts";

const TICK_MINUTES = 2;

/** The two lines measured on 2026-10-01 at `b47add378`, with the numbers of ONE decline in them; `n` makes each copy a different one. */
export const NOT_RELEASED = (n: number) => `NOT RELEASED decline of #${n} as worker-${n} did not land (Refusing rather than ignoring it: an ignored flag runs the default and reports success.)`;
export const UNDELIVERED = (n: number) => `UNDELIVERED claim release not done -- decline of #${n} as worker-${n} did not land (Refusing rather than ignoring it: an ignored flag runs the default and reports success.)`;

const pad = (n: number) => String(n).padStart(2, "0");
/**
 * A journal of `perTick` entries, one array of raw lines per tick.
 *
 * @param perTick one array of raw lines per tick
 * @param options how the journal's last tick is read
 * @param options.lastFinished false leaves the last tick unfinished
 */
export const journal = (perTick: string[][], options?: JournalOptions) =>
  perTick.map((lines, i) => tickText(i, lines, { finished: i < perTick.length - 1 || options?.lastFinished !== false })).join("\n");
/**
 * One tick's `journalctl -o short-iso` text: systemd's start line, the lines, systemd's finish line. `finished: false` is the tick still running.
 *
 * @param index the tick's place in the journal
 * @param lines the raw lines the tick logged
 * @param options the tick's own state
 * @param options.finished false when the tick is still running
 */
function tickText(index: number, lines: string[], { finished = true } = {}) {
  const at = `2026-10-01T${pad(Math.floor((index * TICK_MINUTES) / 60))}:${pad((index * TICK_MINUTES) % 60)}:00+01:00`;
  const row = (unit: string, message: string) => `${at} agents ${unit}[1]: ${message}`;
  return [row("systemd", "Starting a11ign-work-tick.service - a11ign: ask work-gate whether there is work..."),
    ...lines.map((line) => row("node", line)),
    ...(finished ? [row("systemd", "Finished a11ign-work-tick.service - a11ign: ask work-gate whether there is work.")] : [])].join("\n");
}

/**
 * `count` ticks each carrying `make(i)`, so every copy of the line has different numbers in it.
 *
 * @param count how many ticks to make
 * @param make the lines of the tick at index i
 */
export const run = (count: number, make: TickLines) => Array.from({ length: count }, (_, i) => make(i));
