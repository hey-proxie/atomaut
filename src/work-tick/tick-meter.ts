/**
 * The tick's meter: times each named step of one tick, wall and CPU, and reads the totals the cost line reports.
 */
import { childrenCpuMs, setCensusPhase } from "../lib/spawn-census.ts";

export const MS_PER_SECOND = 1000;
export const MICROSECONDS_PER_MS = 1000;

export const round = (ms: number) => Math.round(ms);

type PhaseReadings = Record<string, { wallMs: number; cpuMs?: number; }>;

type MeterSources = {
  clock: () => number;
  cpu: () => { selfMs: number; childrenMs: number; };
  uptimeMs: () => number;
  maxRssKb: () => number;
  begun: (name: string) => void;
  phases: PhaseReadings;
};

/**
 * Times named steps of one tick, wall and CPU (children included), and reads the totals. Every source is a parameter so a test can run a tick of two
 * phases with numbers it states; the defaults are the real ones.
 *
 * `startup` is there from the start: it is node's boot and the imports (`wake.ts` is six thousand lines), which no step of `main()` can time.
 * `begun` is told each phase's name as it starts, before its wall is taken, so the start marker can name the phase a killed tick sat in (agent-org#1542).
 * @param [sources]
 * A phase another process timed has a wall and no CPU, because an unknown CPU is not zero; it is read beside the phase that relayed it, never added to it.
 * @param sources.clock the function
 * @param sources.cpu the function
 * @param sources.uptimeMs the function
 * @param sources.maxRssKb the function
 * @param sources.begun `begun` is told each phase's name as it starts, before its wall is taken, so the start marker can name the phase a killed tick sat in (agent-org#1542).
 */
export function createMeter({ clock = () => performance.now(), cpu = readCpu, uptimeMs = () => process.uptime() * MS_PER_SECOND,
  maxRssKb = () => process.resourceUsage().maxRSS, begun = () => {} }: { clock?: () => number; cpu?: () => { selfMs: number; childrenMs: number; }; uptimeMs?: () => number; maxRssKb?: () => number; begun?: (name: string) => void; } = {}) {
  const sources: MeterSources = { clock, cpu, uptimeMs, maxRssKb, begun,
    phases: { startup: { wallMs: round(uptimeMs()), cpuMs: round(totalCpuMsOf(cpu)) } } };
  return meterWith(sources);
}

function meterWith(sources: MeterSources) {
  return {
    phase: <T>(name: string, step: () => T): T => timedStep(sources, name, step),
    note: (name: string, wallMs: number) => recordPhase(sources, name, { wallMs: round(wallMs) }),
    reading: () => readingOf(sources),
  };
}

function readingOf(sources: MeterSources) {
  const { selfMs, childrenMs } = sources.cpu();
  return { wallMs: round(sources.uptimeMs()), cpuMs: { self: round(selfMs), children: round(childrenMs) }, maxRssKb: sources.maxRssKb(), phases: sources.phases };
}

function timedStep<T>(sources: MeterSources, name: string, step: () => T): T {
  sources.begun(name);
  const [wallFrom, cpuFrom] = [sources.clock(), totalCpuMsOf(sources.cpu)];
  setCensusPhase(name);
  const result = runCensusedStep(step);
  recordPhase(sources, name, { wallMs: round(sources.clock() - wallFrom), cpuMs: round(totalCpuMsOf(sources.cpu) - cpuFrom) });
  return result;
}

function recordPhase(sources: MeterSources, name: string, reading: PhaseReadings[string]): void {
  Object.assign(sources.phases, { [name]: reading });
}

function runCensusedStep<T>(step: () => T): T {
  try {
    return step();
  } finally {
    setCensusPhase(undefined);
  }
}

function totalCpuMsOf(cpu: MeterSources["cpu"]): number {
  const { selfMs, childrenMs } = cpu();
  return selfMs + childrenMs;
}

function readCpu(): { selfMs: number; childrenMs: number; } {
  const { user, system } = process.cpuUsage();
  return { selfMs: (user + system) / MICROSECONDS_PER_MS, childrenMs: childrenCpuMs() };
}
