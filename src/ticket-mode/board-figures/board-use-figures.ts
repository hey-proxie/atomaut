// @ts-check
/**
 * The figures of what the board itself uses and starts (HEY-677). PURE. Every one is a counter, so any window can be worked out and a restart shows as a reset. One that cannot be read is left out: a zero would read
 * as an idle board.
 */
import type { BoardUseReading } from "../board-use/board-use.types.ts";
import type { Sample } from "../failure-alerts/remote-write.types.ts";

const US_PER_SECOND = 1_000_000;

/**
 * The samples of the board on `host`.
 * @param host the host's name
 * @param serviceCpuUsec the processor time of the board's service, all it started included, in µs
 * @param use what the board's process has used and started
 */
export function boardUseFigures(host: string, serviceCpuUsec: number | undefined, use: BoardUseReading | null): Sample[] {
  const samples = (name: string, label: string, values: Readonly<Record<string, number>>): Sample[] =>
    Object.entries(values).map(([key, value]) => ({ labels: { __name__: name, host, [label]: key }, value }));
  const service = serviceCpuUsec === undefined ? [] : [{ labels: { __name__: "atomaut_board_cpu_seconds_total", host }, value: serviceCpuUsec / US_PER_SECOND }];
  if (use === null) return service;
  return [
    ...service,
    ...samples("atomaut_board_thread_cpu_seconds_total", "thread", use.threads as Readonly<Record<string, number>>),
    ...samples("atomaut_board_gc_seconds_total", "kind", use.gc),
    ...samples("atomaut_board_programs_total", "program", use.programs),
  ];
}
