/** The parts of a GitHub Actions workflow the audit reads. */
export type Step = Readonly<{ run?: string; if?: string | boolean; "continue-on-error"?: boolean | string }>;
export type Job = Readonly<{ needs?: string | string[]; if?: string | boolean; steps?: Step[]; "continue-on-error"?: boolean | string }>;
export type Workflow = Readonly<{ on?: string | string[] | Record<string, unknown>; jobs?: Record<string, Job | undefined> }>;

/** A CI job by name, and the command it is said to run. */
export type JobCommand = Readonly<{ job: string; command: string }>;

/** A job and its steps that run the command. */
export type FoundJob = Readonly<{ declared: Job; steps: Step[] }>;

/** What a test sets of a workflow beside its `lint` job. */
export type WorkflowParts = Readonly<{ on?: Workflow["on"]; gate?: Job }>;
