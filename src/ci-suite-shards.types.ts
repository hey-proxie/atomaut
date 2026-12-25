/** One step of a job of `ci.yml`, as the shard tests read it. */
export interface Step { id?: string; name?: string; if?: string; uses?: string; run?: string; env?: Record<string, string>; with?: Record<string, unknown> }

/** One job of `ci.yml`, as the shard tests read it. */
export interface Job { needs?: string[] | string; strategy?: { "fail-fast"?: boolean; matrix?: { shard?: unknown } }; steps?: Step[] }

/** The parts of `ci.yml` that the shard tests read. */
export interface Workflow { jobs: Record<string, Job> }

/** A change made to a copy of the workflow, to check that a check then refuses it. */
export type WorkflowChange = (workflow: Workflow) => void;
