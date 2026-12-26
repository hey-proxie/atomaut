/** The arguments a spawn is called with: its file, then its argv and options. */
export type SpawnArguments = [file: string, argv?: unknown, options?: unknown];

/** A spawn function as the census wraps it: called with its arguments, it returns what the spawn returns. */
export type SpawnFunction = (...arguments_: SpawnArguments) => unknown;

/** When a timed spawn started, and the CPU its children had used by then. */
export type SpawnTiming = { started: number; cpuBefore: number };

/** The phase field of a census record: present only while a phase is running. */
export type PhaseField = { phase?: string; };

/** What a spawn ran, as the census names it: its program, the line, and the repository and subcommand when there are any. */
export type SpawnDescription = { cmd: string; line: string; repo?: string; sub?: string; };

/** A spawn record named by its program and its subcommand, when it has one. */
export type NamedSpawn = { cmd: string; sub?: string; };

/** A named spawn with its wall time, as the summaries count it. */
export type TimedSpawn = { cmd: string; sub?: string; ms: number | null; };

/** A timed spawn that also carries the tick phase it ran in. */
export type PhasedSpawn = { cmd: string; sub?: string; ms: number | null; phase?: string; };

/** Names a spawn record for a count, or leaves it out with `undefined`. */
export type SpawnNamer = (record: NamedSpawn) => string | undefined;

/** Reads the text of `/proc/self/stat`. */
export type StatReader = () => string;

/** How many spawns were started under one name, and their wall time in ms. */
export type Tally = { n: number; wallMs: number; };

/** The fields of one census line that the cost line reads back. */
export type CensusLine = { cmd: string; line: string; ms: number | null; };

/** One census record: what ran, its wall and CPU, and the repository and subcommand when there are any. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- read back from the census file, where spawn-census.ts's recordTimedSpawn writes `cpuMs: null` for an unread CPU and the untimed record (`ms: null`) has no `cpuMs` key
export type CensusReading = { cmd: string; line: string; ms: number | null; cpuMs?: number | null; repo?: string; sub?: string; };

/** Tallies keyed by name. */
export type Totals = Record<string, Tally>;

/** A slow command line, with its wall time in ms. */
export type SlowSpawn = { line: string; ms: number; };

/** A command line that burned CPU, with its CPU and wall times in ms. */
export type HotSpawn = { line: string; cpuMs: number; ms: number; };

/** The reading the cost line carries for one tick: per command, per repository, per subcommand, per phase, and the slowest and hottest lines. */
export type CensusSummary = {
    commands: Totals; ghRepos: Totals;
    subcommands: Totals; phaseCalls: Record<string, Totals>;
    slowest: SlowSpawn[]; hottest: HotSpawn[];
};

/** The per-command and per-repository tallies of a set of records. */
export type CountsByCommand = { commands: Totals; ghRepos: Totals; };

/** One gate step: its name, its wall and CPU in ms (CPU `null` when unknown), and the `gh` calls it started (`null` when not counted). */
export type GateSpan = { name: string; wallMs: number; cpuMs: number | null; ghCalls: number | null };

/** A reading of the clocks the gate's spans are measured from: wall, CPU and `gh` calls so far. */
export type GateReading = { wallMs: number; cpuMs: number | null; ghCalls: number | null };
