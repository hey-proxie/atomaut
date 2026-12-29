import type { Phase } from "../queue/queue-entries-and-outcomes.ts";
import type { SliceScope } from "./scope.types.ts";

/** The name of a scope of the runs' slice, read: its unit, the time in ms it was made, and whether it is a command's. */
export type ScopeName = Readonly<{ unit: string; time: number; command: boolean }>;

/** What a board's passes keep: the lines it has said once (`said`), the run scopes it saw hold an open pane's shell (`seen`) and the scopes its last completed pass found left (`leftLast`). */
export type Memory = { said: Set<string>; seen: ReadonlySet<string>; leftLast: ReadonlySet<string> };

/** What the open panes show: the run scopes their shells are in, and the units their environments name that are in no run scope. */
export type OpenPanes = Readonly<{ scopes: ReadonlySet<string>; unscopedUnits: ReadonlySet<string> }>;

/** What one open pane's shell shows: the run scope it is in, or else the units its environment names. */
export type PaneShell = Readonly<{ scope: string | null; units: readonly string[] }>;

/**
 * What the board knows of its runs: the units it has a run folder for, the units of the runs its queue holds as live or parked, its herdr session, and the run scopes this instance saw hold an open pane's shell.
 */
export type Board = Readonly<{ units: ReadonlySet<string>; live: ReadonlySet<string>; session: string; seen: ReadonlySet<string> }>;

/** A run entry's phase, which says whether its run is under way. */
export type PhasedRun = Readonly<{ phase: Phase }>;

/** Lists the scopes of the runs' slice. */
export type ListScopes = () => Promise<readonly SliceScope[]>;

/** A fake process of a test's host that is a pane's shell: its cgroup, its OOM score, its children, and its environment text. */
export type ShellFixture = { cgroup: string; score: number; children: number[]; environ: string };

/** A made-up board for the run-scope tests: the scopes it lists, the open panes, the run folders and the queue's runs, and the reads and stops that fail. */
export type ScopesBoardSetup = Readonly<{
  scopes: string[]; shells: Record<string, ShellFixture>; folders?: string[]; live?: string[]; refuse?: string; listFails?: boolean; shellFails?: string; closesAfterListing?: string;
  failed?: string[]; stoppedAtCap?: boolean; sessions?: Record<string, string[]>; commands?: Record<string, string[]>; writers?: { id: string; phase: string }[]; publish?: { id: string; phase: string }; failedPasses?: number[]; closedFrom?: number; lingers?: boolean; gonePasses?: number[]; waiting?: string[]; reviewEnds?: boolean;
}>;
