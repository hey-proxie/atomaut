import type { fakeTicket } from "../../plugins/fakes/tracker.ts";
import type { HealthFigures } from "../instance-health/health-figures.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { Watch } from "./watch.types.ts";

/** One step of a reopen: what it is called in the log, the work (true when it is done), and how the watch records it. */
export type Step = Readonly<{ name: string; owed: (watch: Watch) => boolean; run: (watch: Watch) => Promise<boolean>; record: (watch: Watch) => Watch }>;

/** What a sweep reads before it decides: the tracker's completed flags (null when it could not say), and the merge commits the running version holds. */
export type SweepRead = Readonly<{ completed: ReadonlyMap<string, boolean> | null; held: ReadonlySet<string> }>;

/** The job one reopen step is done for: the watches file, the ticket's key, and the step. */
export type DoStepJob = Readonly<{ path: string; key: string; step: Step }>;

/** The parts of a tool folder's `package.json` the sweep reads: its version, which may be missing. */
export type ParsedPackage = Readonly<{ version?: unknown }>;

/** The options of the test world: the keys of its queued tickets, and the fields merged into each fake ticket. */
export type WorldOptions = Readonly<{ keys?: readonly string[]; over?: Parameters<typeof fakeTicket>[1] }>;

/** A test context that carries a tool hook to run. */
export type WithHook = { hook: { bin: string } };

/** A test context whose tracker reads a source. */
export type WithSource = { source: unknown };

/** A test tracker whose state reads are replaced. */
export type WithStateTypes = { stateTypes: unknown };

/** A test tracker whose move-out is replaced. */
export type WithRestoreState = { restoreState: unknown };

/** A test context whose queue store is replaced. */
export type WithStore = { store: { set: (queue: Queue) => void } };

/** A test context whose dependencies are replaced. */
export type WithDependencies = { deps: object };

/** The figures the health route serves in a test, which a test changes as it goes. */
export type ServedHolder = { figures: HealthFigures | null };

/** A temporary tool folder a test writes its release into. */
export type ToolFolder = { root: string; release: (next: string) => void };
