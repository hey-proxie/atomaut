/** A `packages:` entry of a lockfile: its key (`name@version`), its name and version, and whether the registry can date it. */
export type LockEntry = Readonly<{ key: string; name: string; version: string; source: "registry" | "elsewhere" }>;

/** An entry the registry dates, with its publish time and the time the window ends for it, as ISO strings. */
export type Dated = Readonly<{ key: string; published: string; passesAt: string }>;

/** A registry that could not answer: why, and the network code of the error under it when it had one. */
export type Unreadable = Readonly<{ kind: "unreadable"; reason: string; code?: string }>;

/** An entry `minimumReleaseAgeExclude` exempts: its key and the pattern that matched. pnpm does not date it, so the registry is not asked. */
export type Excluded = Readonly<{ key: string; pattern: string }>;

/** What the check found: the entries held, the ones old enough, the ones exempt, the ones the registry does not date, or that the registry could not be read. */
export type Verdict = Unreadable | Readonly<{ kind: "clear" | "held"; held: readonly Dated[]; old: readonly Dated[]; excluded: readonly Excluded[]; notChecked: readonly string[] }>;

/** The registry's answer for one version: its ISO publish time, or `null` when it names none. Rejects when the registry cannot be read. */
export type PublishedAt = (name: string, version: string) => Promise<string | null>;

/** The registry's answer for one entry: its key, and the publish time it gave, or none. */
export type Answer = Readonly<{ kind: "answer"; key: string; when: string | null }>;

/** The arguments of `checkReleaseAge`: the two lockfile texts, the registry, the clock, the exempt patterns and the window. */
export type CheckReleaseAgeArguments = { base: string; head: string; published: PublishedAt; now: number; exclude?: readonly string[]; windowMinutes?: number };

/** The part of a parsed lockfile this check reads: its `packages:` map, each entry with its resolution. */
export type LockfileShape = { packages?: Record<string, { resolution?: Record<string, unknown> }> } | null;

/** The clock: the time now, in milliseconds. */
export type Clock = () => number;

/** Does one thing when a read fails, and returns nothing. */
export type Forget = () => void;

/** Reads a URL as parsed JSON, rejecting when it cannot be read. */
export type JsonFetch = (url: string) => Promise<unknown>;

/** Reads the packument of a package by its name. */
export type PackumentReader = (name: string) => Promise<unknown>;

/** A packument read that is kept: when it was started, and the read itself. */
export type KeptPackument = { at: number; read: Promise<unknown> };

/** The `time` map of a packument, which gives a publish time for each version. */
export type PackumentTimes = { time?: Record<string, string> } | null;

/** The network code of a failed read, when the error had one. */
export type ErrorCode = { code?: string };

/** An error as a registry read may throw it: with a code on itself, or on its cause. */
export type CodedError = { code?: unknown; cause?: { code?: unknown } } | null;

/** An error's cause, when the cause may carry a network code. */
export type CauseCode = { cause?: { code?: unknown } } | null;

/** The result of one run of the CLI in a test: its exit code, and the lines it said. */
export type CliRun = { code: number; said: string[] };

/** A fake registry for a test: its lookup, and the `name@version` keys it was asked about. */
export type FakeRegistry = { published: PublishedAt; asked: string[] };

/** The text of a `pnpm-workspace.yaml` at a revision, or none when the revision has no such file. */
export type WorkspaceAt = (rev: string) => string | null;
