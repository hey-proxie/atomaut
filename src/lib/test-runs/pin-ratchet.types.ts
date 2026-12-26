import type { PinGit } from "../git/pin-git.types.ts";

/** A declaration that one entry of a pinned population is intended: its `name`, and the `reason` it is there. */
export type Declaration = { name: string; reason: string };

/** The commit a change is judged against, or why there is none: `ref` names it, `unreadable` says why it cannot be read. */
export type Base = { ref: string } | { unreadable: string };

/** Lists a pinned population under a tree: `changed` is the set of paths the change touches, or null to list everything. */
export type Scan = (root: string, base: { changed: Set<string> | null }) => string[];

/** The options of `judgePin`: the population, its declared entries and the repository it is judged in. */
export type JudgePinOptions = { repo: string; paths: string[]; scan: Scan; current: string[]; declared: Declaration[]; env?: NodeJS.ProcessEnv; git?: PinGit; };

/** The verdict of `judgePin`: the undeclared entries, and which form of the ratchet ran, for the assertion message. */
export type PinJudgement = { undeclared: string[]; judged: string; };

/** The entries `undeclaredGrowth` judges, and the base they are judged against (null when none can be read). */
export type UndeclaredGrowthInput = { current: string[]; base: string[] | null; declared: Declaration[]; };

/** The inputs of `scanAtBase`: the repository, the commit and paths to extract, and the scan that lists them. */
export type ScanAtBaseInput = { repo: string; ref: string; paths: string[]; scan: Scan; changed?: Set<string> | null; git?: PinGit; };
