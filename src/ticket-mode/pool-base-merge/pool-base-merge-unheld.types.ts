// @ts-check

import type { BaseMerge } from "../pool-settle/pool-outcome.types.ts";

/** An open pull request, and the repository it was listed under. */
export type Listed = Readonly<{ repository: string; url: string }>;

/** What an open pull request needs of its base: the head it was read at, the branch it merges into, and whether it conflicts or only lags. */
export type Need = Readonly<{ head: string; base: string | null; kind: "merging" | "behind" }>;

/** What there is to report of an update the host was asked for: the record to keep of it, and the line that says it. */
export type Report = Readonly<{ next: BaseMerge; line: string }>;
