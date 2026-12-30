import type { PoolDependencies } from "../../pool/pool-seams.types.ts";
import type { WriterRun } from "../../queue/queue-entries-and-outcomes.ts";

/** The kinds of run of the board's own. */
export type Kind = WriterRun["mode"] | "publish";

/** How a test's run starts: its kind, herdr's status for it, and whatever a case changes of the board and of the run's record. */
export type Given = Readonly<{
  kind: Kind;
  status?: string;
  /** What the pane's Claude process holds. A bare pane's unless given. */
  env?: Record<string, string> | "unreadable";
  screen?: string;
  waitingSince?: number;
  seenWorking?: boolean;
  tickets?: Record<string, unknown>;
  dependencies?: Partial<PoolDependencies>;
}>;

/** What a test does as herdr is asked for a verb, and the verb it refuses. */
export type Hooks = { refused: string | null; on: Record<string, () => void> };

/** A case of a run that cannot be started again: what it starts as, whether herdr loses its session, and what the log says. */
export type Uncheckable = Readonly<{ name: string; given: Given; lose?: boolean; why: string }>;
