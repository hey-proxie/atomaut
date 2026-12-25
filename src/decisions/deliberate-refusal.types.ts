import type { readFileSync } from "node:fs";
import type { ClosesFacts } from "../closes-mismatch-check.types.ts";
import type { processState } from "../routes/triage-provider.ts";

/** The verdict on a pull request: `clear` to arm it, `refused` with the reasons, or `cannot-ask` when a read failed. */
export type DeliberateRefusal = { kind: "clear" } | { kind: "refused" | "cannot-ask"; why: string };

/** The seams `deliberateRefusalVerdict` reads through: `run` is the caller's `gh`; the rest default to reads made through it. */
export type DeliberateRefusalReads = {
  branchTip?: (branch: string) => string | null;
  facts?: (body: string, pull: PullFacts) => ClosesFacts;
};

/** The pull request's number, repository, head and author, as the `Closes` comparison reads them. */
export type PullFacts = { number: number; repo: string; headSha: string; headRef: string; author: string | null };

/** A `gh` call: its arguments in, its output text out. */
export type RunCommand = (arguments_: string[]) => string;

/** The seams the switches are read through, each defaulted. */
export type RefusalSwitchesOptions = {
  read?: typeof readFileSync;
  diagnostic?: (line: string) => void;
  state?: typeof processState;
};

/** The pull request a verdict is asked about: its number, repository, the caller's `gh`, and the reads and author the caller already holds. */
export type VerdictCall = {
  number: number | string;
  repo: string;
  run: RunCommand;
  author?: string | null;
  reads?: DeliberateRefusalReads;
};

/** What the merge-safety and `Closes` verdicts are asked with: the call, plus the head and the pull request's own facts. */
export type VerdictNeed = {
  number: number | string;
  repo: string;
  run: RunCommand;
  headSha: string;
  headRef: string;
  prLabels: string[] | null;
  author: string | null;
  body: string;
  reads: DeliberateRefusalReads;
};

/** The exit code and reasons of the merge-safety verdict. */
export type SafetyVerdict = { code: number; reasons: string[] };

/** The head a pull request names: its commit's sha and its branch's ref, each empty when none is named. */
export type HeadOf = { sha: string; ref: string };

/** A pull request as GitHub wrote it, read only for the fields this file asks about. */
export type GhPull = {
  state?: unknown;
  body?: unknown;
  labels?: unknown;
  user?: { login?: unknown } | null;
  head?: { sha?: unknown; ref?: unknown; repo?: { full_name?: unknown } | null } | null;
  base?: { repo?: { full_name?: unknown } | null } | null;
};

/** A label as GitHub wrote it, read only for its name. */
export type LabelLike = { name?: unknown };

/** The claimed-row facts of the `Closes` comparison, as the host reads them. */
export type ClaimedFacts = ClosesFacts["claimed"];

/** The inputs of the acceptance facts: the pull request's body, and its facts. */
export type AcceptanceFacts = { text: string | null; named: string };
