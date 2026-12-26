import type { Step, Workflow } from "./release-dry-run-fixture.types.ts";

/** A test of one workflow step, such as whether it is the `touched` step. */
export type StepPredicate = (step: Step) => boolean;

/** An edit of a copy of the parsed ci.yml, returning the edited copy. */
export type WorkflowEdit = (workflow: Workflow) => Workflow;

/** An edit of one step's `run:` script, returning the new script. */
export type RunEdit = (run: string) => string;
