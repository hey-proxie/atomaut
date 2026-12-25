import type { lookupRequiredContexts, lookupCheckRuns } from "./lookups.ts";

export type ArmedPrReaders = { run?: (arguments_: string[]) => string; requiredContexts: typeof lookupRequiredContexts; checkRuns: typeof lookupCheckRuns; };

/** A branch's armed pull request, as the lookup reports it: its number, whether it is armed and green, how far behind `main` it is, and its review decision. */
export type ArmedPrStatus = ArmedPrStanding & { number: number | null; behindBy: number | null; };

/** The part of an armed pull request's standing that the armed-merge race reads. */
export type ArmedPrStanding = { armed: boolean; green: boolean | null; behindBy?: number | null; reviewDecision?: string | null; };
