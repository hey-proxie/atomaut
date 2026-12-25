/**
 * The result shapes a command classification, a section, a closes declaration and a job's capabilities are read into. They are types only, so each reading module can name them without importing the module that holds the reading.
 */
/** How a command line is classified: runnable, refused with the reason, or prose that was never a command. */
export type Classification = { verdict: "runnable" } | { verdict: "refused", reason: string } | { verdict: "prose", reason: string };

/** One section of a pull request body: missing, declared as none, its commands, or duplicated with where each copy sits. */
export type Section = { kind: "missing" } | { kind: "none", reason: string } | { kind: "commands", commands: string[] } | { kind: "duplicate", occurrences: { line: number, text: string }[] };

/** one row a body names: `repo` is `owner/name`, or null for a bare `#N` (the PR's own repository's) */
export type ClosesReference = { repo: string | null, number: number };

/** What the `Closes:` declaration of a body says: missing, malformed, none, or the rows it closes. */
export type ClosesDeclaration = { kind: "missing" } | { kind: "malformed", detail: string } | { kind: "none", reason: string } | { kind: "closes", numbers: number[], references?: ClosesReference[] };

/**
 * `corpus` is optional so that capabilities literals predating it still type-check. An absent key reads as unmet, never as granted.
 */
export type JobCapabilities = { history: boolean, token: boolean, fleet: boolean, corpus?: boolean };

/** The `closes` arm of a declaration: the rows it names, with their repositories when one was written. */
export type ClosesListDeclaration = Extract<ClosesDeclaration, { kind: "closes" }>;
