import type { RUNGS } from "./pr-ownership.ts";

/**
 * `trackerRepo` is the home repository (`owner/repo`) the row lives in, which the title rung's reference names; without it that rung cannot match, and a rung that cannot be read is no match, never a guess. `soleHolder` is whether the session holds no other claimed row: only then does its label say WHICH row a pull request is for
 */
export type Claim = { row: number, branch: string | null, session: string, trackerRepo?: string, soleHolder?: boolean };

/** A `gh pr list --json` object, open or merged, as the ownership rungs read it. */
export type OwnablePr = { headRefName?: string, title?: string, labels?: (string | { name?: string })[] };

/** A pull request the ownership test builds: its number, head, title, labels, merge date and repository. */
export type FixturePr = { number: number; headRefName?: string; title?: string; labels?: { name: string }[]; mergedAt?: string; repoKey?: string; reviewDecision: string | null };

/** Which list a pull request is read from in the test: the open one or the merged one. */
export type ClaimLane = "open" | "merged";

/** A rung of the ownership ladder, as the test names it. */
export type OwnRung = (typeof RUNGS)[number];

/** The inputs of one cell of the ownership table: the lane, the rung, and whether the pull request is in another repository. */
export type CellOwnsInput = { lane: ClaimLane; rung: OwnRung; elsewhere: boolean };

/** A named pull request that must not be owned. */
export type NamedNegative = { name: string; pr: FixturePr };

/** The reason a release reading gives. */
export type ReasonRead = { why: string };

/** The merged pull request a release reading names. */
export type MergedPrRead = { mergedPr: number };
