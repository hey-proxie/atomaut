/** The `on:` keys of a parsed workflow are read from this. */
export interface WorkflowTriggers {
  on: Record<string, unknown>;
}

/** A job of a workflow, as far as its runner is read. */
export interface JobRunner {
  "runs-on"?: unknown;
}

/** A step of a job: the action it uses, the command it runs, and its inputs. */
export interface WorkflowStep {
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
}
