import type { ClosedCommit } from "../../src/plugins/contracts/code-host/pull-reads.types.ts";

/** A pull request as `gh pr view` printed it: only the fields a read of closed or open work uses, each unknown until it is checked. */
export type Pull = { number?: unknown; state?: unknown; baseRefName?: unknown; headRefName?: unknown; headRefOid?: unknown };

/** The state a pull request must be in for its work to be read: `CLOSED` for what a closed one still held, `OPEN` for what an open one holds. */
export type WorkState = "CLOSED" | "OPEN";

/** A pull request whose base branch, branch and head commit are all text. */
export type NamedPull = Pull & Record<"baseRefName" | "headRefName" | "headRefOid", string>;

/** A pull request's address as the URL spells it: its repository (`owner/name`) and its number, as text. */
export type PullAddressParts = { repository: string; number: string };

/** The base branch, branch and head commit of a pull request whose work is read. */
export type WorkPull = { baseRefName: string; headRefName: string; headRefOid: string };

/** What a read of a pull request's work is made of: the text of its compare, its address, its number and the pull request itself. */
export type WorkInput = { compare: string; url: string; number: string; pull: WorkPull };

/** What a compare's answer holds: its commits and its files, each without repeats, and the total the compare counted. */
export type CompareReading = { commits: ClosedCommit[]; files: string[]; total: number };
