import type { GitRunner } from "./git-comparison.types.ts";

/** Says one line of a log. */
export type LogLine = (line: string) => void;

/** What `staleRuleReason` read of the caller, and where this module lives, for the checkout's own comparison. */
export type CheckoutPr = Readonly<{ here: string; repoRoot: string | undefined; ruleEntry: string; run: GitRunner | undefined; files: string[] | undefined; log: LogLine; }>;

/** What the comparison with a held release runs over: the root, the pathspec, the caller's reader and logger, and the release. */
export type ReleasePr = Readonly<{ root: string; spec: string[]; run: GitRunner | undefined; log: LogLine; release: string; }>;

/** What a behind-the-release refusal names: the count, the files that moved or the whole pathspec, and the release. */
export type BehindTextPr = Readonly<{ behind: number; moved: string[]; spec: string[]; release: string; }>;

/** A checkout's unreleased-note inputs: its root, the pathspec, the reader and the logger. */
export type UnreleasedNoteInputs = { root: string; spec: string[]; run?: GitRunner; log: LogLine; };

/** The inputs of a checkout compared without a release: its root, the pathspec, the reader and the logger. */
export type WithoutReleaseInputs = { root: string; spec: string[]; run?: GitRunner; log: LogLine; };
