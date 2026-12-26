/** The interface `public-interface.test.ts` declares: each subpath with the names it gives, and the data subpaths. */
export type Declared = { exports: Record<string, readonly string[]>; data: readonly string[] };

/** One import of the package a consumer makes: the file, the specifier it names and the names it takes from it. */
export type Use = { file: string; specifier: string; names: string[] };

/** The problems a fixture tree shows, and how many uses the scan found in it. */
export type ProblemsOfTree = { problems: string[]; uses: number };

/** Every use a scan found under a tree, and how many files it read. */
export type TreeScan = { uses: Use[]; filesRead: number };

/** A step of a workflow job, as the parsed `release.yml` holds it. */
export interface Step { name?: string; run?: string; uses?: string; with?: Record<string, unknown>; env?: Record<string, string>; if?: unknown; "continue-on-error"?: unknown }

/** A job of a workflow, as the parsed `release.yml` holds it. */
export interface Job { needs?: string | string[]; steps?: Step[]; uses?: string; if?: unknown; "continue-on-error"?: unknown }

/** A parsed `release.yml`: its jobs by name. */
export interface Workflow { jobs: Record<string, Job> }

/** The fields that excuse a job or a step from a red check: an `if:` or a `continue-on-error`. */
export type Excusable = { if?: unknown; "continue-on-error"?: unknown };

/** Tells whether a step is the one a mutation looks for. */
export type StepMatcher = (step: Step) => boolean;

/** Makes a changed step from a step. */
export type StepChange = (step: Step) => Step;

/** Makes a changed job from a job, or `undefined` to remove it. */
export type JobChange = (job: Job) => Job | undefined;

/** Makes a changed workflow from a workflow. */
export type WorkflowChange = (workflow: Workflow) => Workflow;
