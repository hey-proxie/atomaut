/** One job of a workflow file, as the release-tag test reads it. */
export interface Job { uses?: string; with?: Record<string, unknown>; secrets?: unknown; steps?: unknown[]; needs?: unknown }

/** A parsed workflow file: its jobs by name. */
export interface Workflow { jobs: Record<string, Job> }

/** The parts of package.json this test reads: its pinned package manager, its scripts and its dependencies. */
export interface PackageJson { packageManager?: string; scripts: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string> }

/** One property of the release call, checked: the problems it finds, each as a sentence. */
export type WorkflowCheck = (workflow: Workflow) => string[];

/** An edit of the package.json and the lockfile text a premise test breaks, returning the broken pair. */
export type LockfileMutation = (packageJson: PackageJson, lock: string | undefined) => [PackageJson, string | undefined];

/** An edit of a copy of the parsed release.yml, returning the edited copy. */
export type WorkflowEdit = (workflow: Workflow) => Workflow;
