/** A fact the sign-off checks: its id as a body names it, and the states it can be in. */
export type FactEntry = { id: string; states: string[]; };

/** The owned paths, and the facts a change to them must state. */
export type OwnedPathFacts = { owned: string[]; facts: FactEntry[]; };

/** The sign-off's pure verdict: its exit code, and the reasons it gives for a refusal or an inconclusive answer. */
export type SignoffVerdict = { code: number; reasons: string[]; };

/** The inputs of the pure sign-off verdict: the changed paths, the pull request body and the facts, each `null` when it could not be read. */
export type SignoffArguments = {
  changed: string[] | null; body: string | null;
  facts: OwnedPathFacts | null;
};

/** A fact that its body names with more than one state: the fact and the lines that name them. */
export type ContradictedFact = { fact: FactEntry; lines: string[]; };

/** What the body states about the owned facts: the facts it does not name, and the facts whose lines contradict each other. */
export type FactFindings = { unstated: FactEntry[]; contradicted: ContradictedFact[]; };

/** The lines that declare one fact: every line the fact owns that says one of its states, and the set of states they name. */
export type FactDeclarations = { declaringLines: string[]; statesNamed: Set<string>; };
