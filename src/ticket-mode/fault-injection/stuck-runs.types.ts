import type { RunStatus } from "../board-view/view-types-and-filters.types.ts";
import type { RunEvent } from "../queue/run-log.ts";

/** One run as the scenario left it: its key, its status, whether that status says by itself where the run is, the reason its card shows (null for none), and its run log. */
export type RunVerdict = Readonly<{ key: string; status: RunStatus; explained: boolean; reason: string | null; log: readonly RunEvent[] }>;

/** One scenario's result: its name, what it injected, every run as it left it, and the lines the board wrote to its journal (stderr) while it ran. */
export type ScenarioResult = Readonly<{ name: string; faults: string; runs: readonly RunVerdict[]; journal: readonly string[]; /** Each breach of the four things that hold after a recovery (`invariants.ts`). */ violations: readonly string[] }>;
