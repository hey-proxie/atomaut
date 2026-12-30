import type { Entry } from "../../../ticket-mode/queue/queue-entries-and-outcomes.ts";

/** An agent as `agent list` gives it: only the workspace is read, the rest is written to the evidence as it came. */
export type AgentRow = Readonly<{ workspace_id?: string }>;

/** What one stand-in run showed at one moment. */
export type RunState = Readonly<{ agent: unknown; screen: string | null; entry: Entry; prompts: readonly string[] }>;

/** What the restart and the board's pass over it showed. */
export type Observation = Readonly<{
  herdrStartedAt: Readonly<{ before: string | null; after: string | null }>;
  runs: Readonly<Record<string, Readonly<{ before: RunState; after: RunState }>>>;
  log: readonly string[];
}>;

/** A piece of work whose standard error is collected rather than written. */
export type CollectedWork = () => Promise<void>;
