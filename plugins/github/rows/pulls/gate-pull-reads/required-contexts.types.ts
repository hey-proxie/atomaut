import type { RowsRun } from "../../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** One `gh` read: what it answered, or the first line of why it was refused. Never both, never thrown. */
export type Attempt = { answer: string; refusal?: undefined } | { refusal: string; answer?: undefined };

/** The two facts a `branches/main` answer gives the gate: whether `main` is protected, and its classic required contexts. */
export type ClassicProtection = { protected: unknown; contexts: unknown };

/** A place the required checks may be listed: the REST path to read, how to take the names out, and how to show the answer when it has no names. */
export type RequiredSource = { path: string; names: (parsed: unknown) => unknown; shown?: (parsed: unknown) => unknown };

/** The request that reads the required checks of `main`: the executor, and the repository as `owner/name` or the `{owner}/{repo}` placeholder. */
export type RequiredContextsRequest = { run: RowsRun; repo?: string };

/** The request that reads one required-check source: the executor, the repository, and the list that collects what a source said. */
export type RequiredSourceRequest = { run: RowsRun; repo: string; reports: string[] };

/** One rule of a `rules/branches/main` answer, as far as the required checks are read from it. */
export type BranchRuleAnswer = { type?: unknown; parameters?: { required_status_checks?: ({ context?: unknown } | null)[] } };

/** A `branches/main` answer, as far as the classic protection is read from it. */
export type BranchAnswer = { protected?: unknown; protection?: { required_status_checks?: { contexts?: unknown } } };
