// @ts-check
/**
 * The journal lines of a board's run scopes' CPU figures (HEY-717): one for the host, then one for each run. The store is searched for the host line to tell which hosts write them. A figure that was not read has no field: it is never 0.
 * @module
 */
import type { HostFigures, RunFigures, ScopeFigures } from "./write.types.ts";

/** What every line starts with, after the board's own name. */
export const FIGURES_PREFIX = "scope figures: ";

/** What the host line starts with, after the board's own name. */
export const HOST_PREFIX = `${FIGURES_PREFIX}host `;

/** A line is shorter than this with the board's name before it, since `ticket:journal` cuts a longer one. */
export const LINE_LIMIT = 300;

/** What the journal puts before each line the board logs. */
const BOARD_NAME = "ticket:serve: ";

/** The host line: the `release`, the number of `runs`, and the `cpuSomeUsec` and `cpuSomeAvg300` of the host's CPU pressure. PURE. */
export const hostLine = ({ release, runs, cpuSomeUsec, cpuSomeAvg300 }: HostFigures): string =>
  `${HOST_PREFIX}release=${release} runs=${runs}${fields({ cpu_some_us: cpuSomeUsec, cpu_some_avg300: cpuSomeAvg300 })} level=info`;

/** The line of one run's `figures`: both scopes' times, and their quota periods where the line has room for them. PURE. */
export function runLine(figures: RunFigures): string {
  const { unit, since, run, bare } = figures;
  const head = `${FIGURES_PREFIX}run ${unit} since=${since}`;
  const times = fields({ run_wait_us: run.waitUsec, run_throttled_us: run.throttledUsec, bare_wait_us: bare.waitUsec, bare_throttled_us: bare.throttledUsec });
  const whole = `${head}${times}${periodFields(run, bare)} level=info`;
  return BOARD_NAME.length + whole.length < LINE_LIMIT ? whole : `${head}${times} level=info`;
}

const periodFields = (run: ScopeFigures, bare: ScopeFigures): string => fields({ run_periods: run.periods, run_stopped: run.stopped, bare_periods: bare.periods, bare_stopped: bare.stopped });

/** ` name=value` for each of `values` that is there. PURE. */
const fields = (values: Readonly<Record<string, number | undefined>>): string =>
  Object.entries(values).map(([name, value]) => (value === undefined ? "" : ` ${name}=${value}`)).join("");
