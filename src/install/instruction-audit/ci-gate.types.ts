import type { RequiredCheck } from "./audit.types.ts";

/** The parts of a GitHub Actions workflow the audit reads. */
export type Step = Readonly<{ run?: string; if?: string; "continue-on-error"?: boolean }>;
export type Job = Readonly<{ needs?: string | string[]; if?: string; steps?: Step[]; "continue-on-error"?: boolean }>;
export type Workflow = Readonly<{ jobs?: Record<string, Job | undefined> }>;

/** A CI job by name, and the command it is said to run. */
export type JobCommand = Readonly<{ job: string; command: string }>;

/** A job, its steps that run the command, and the check a pull request must pass. */
export type FoundSteps = Readonly<{ declared: Job; steps: Step[]; requiredCheck: RequiredCheck }>;
