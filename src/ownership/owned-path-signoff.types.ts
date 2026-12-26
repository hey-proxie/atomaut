import type { OrgSideVerdict } from "../specs/acceptance-commands.types.ts";

/** A fact the sign-off checks: its id as a body names it, and the states it can be in. */
export type FactEntry = { id: string; states: string[]; };

/** The owned paths, and the facts a change to them must state. */
export type OwnedPathFacts = { owned: string[]; facts: FactEntry[]; };

/** The check-run rollup entry the ownedPaths job is read from: its name and its conclusion. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- GitHub's statusCheckRollup entries: a check run's conclusion is null while it runs, and a commit status (StatusContext) has no conclusion key at all
export type RollupCheck = { name?: string; conclusion?: string | null; };

/** The sign-off's pure verdict: its exit code, and the reasons it gives for a refusal or an inconclusive answer. */
export type SignoffVerdict = { code: number; reasons: string[]; };

/** The inputs of the pure sign-off verdict: the changed paths, the pull request body and the facts, each `null` when it could not be read. */
export type SignoffArguments = {
  changed: string[] | null; body: string | null;
  facts: OwnedPathFacts | null;
};

/** The eligibility rule's answer: asked of the org side, or not, and why not. */
export type EligibilityAnswer = { eligible: true; } | { eligible: false; reason: string; };

/** The inputs of the org-side verdict: the eligibility rule and the facts to sign off against, read from the home checkout by default. */
export type OwnedPathsArguments = {
  eligible: (pr: any) => EligibilityAnswer;
  facts?: () => OwnedPathFacts | null;
};

/** A fact that its body names with more than one state: the fact and the lines that name them. */
export type ContradictedFact = { fact: FactEntry; lines: string[]; };

/** What the body states about the owned facts: the facts it does not name, and the facts whose lines contradict each other. */
export type FactFindings = { unstated: FactEntry[]; contradicted: ContradictedFact[]; };

/** The lines that declare one fact: every line the fact owns that says one of its states, and the set of states they name. */
export type FactDeclarations = { declaringLines: string[]; statesNamed: Set<string>; };

/** The arguments of the shadow verdict: the switches, the job's own verdict, and the org-side verdict of the pull request. */
export type ShadowArguments<PR> = {
  switches: Readonly<Record<string, unknown>>; job: "pass" | "fail" | null; verdictOf: (pr: PR) => OrgSideVerdict;
};

/** `agree`: the same pass or fail as the job. `disagree`: the two differ, which the canary counts. `not-compared`: the home did not run to an end, or the job's verdict was not read. */
export type ShadowOwnedPaths =
  | { on: false; }
  | { on: true; blocks: false; verdict: OrgSideVerdict; job: "pass" | "fail" | null; agreement: "agree" | "disagree" | "not-compared"; };

/** A shadow case of the test: the org-side verdict's kind, the job's verdict, and the agreement the record must say. */
export type ShadowCase = [OrgSideVerdict["kind"], "pass" | "fail" | null, string];

/** Gives the org-side verdict of a shadow case. */
export type VerdictSource = () => OrgSideVerdict;
