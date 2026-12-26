import type { Clock, PublishedAt } from "./release-age.types.ts";

/** Reads a lockfile's text at a revision in a checkout, or `null` when the revision holds no such file. */
export type ShowAt = (rev: string, path: string, checkout: string) => string | null;

/** Writes one line of output. */
export type LineWriter = (line: string) => void;

/** What the CLI reads: the arguments, a lockfile's text at a revision (`null` when absent), the registry, the clock, and where a line goes. */
export type CliDependencies = Readonly<{ argv: readonly string[]; show: ShowAt; published: PublishedAt; now: Clock; say: LineWriter }>;

/** The parsed flags: the base and head revisions, the lockfile paths, and the checkout the revisions are read in. */
export type CliArguments = Readonly<{ base: string; head: string; lockfiles: readonly string[]; checkout: string }>;
