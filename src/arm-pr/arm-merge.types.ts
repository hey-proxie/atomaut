import type { defaultSleep } from "./arm-merge.ts";
import type { Run } from "./code-host-reads.types.ts";
/** What an arm step returns: the verdict, and the failure of a granted jump that was not confirmed at the front, if any. */
export type ArmOutcome = { outcome: ArmVerdict; jumpFailure: string | null; };

/** The state an arm step settles on: whether the PR is armed, and the reason it says. */
export type ArmVerdict = { armed: boolean; reason: string; };

/** A pull request as an arm step names it: its number and the repository it lives in. */
export type PullRef = { number: string; repo: string; };

/** A pull request with the body its jump declaration is read from. */
export type PullWithBody = PullRef & { prBody: string | null; };

/** What the jump decision is read from: the repository, the PR body, and the seams it uses. */
export type JumpDecisionInput = { repo: string; prBody: string | null; run?: Run; error: (line: string) => void; };

/** The optional seams armMerge takes; a test replaces them. */
export type ArmMergeDependencies = { run?: Run; sleep?: typeof defaultSleep; attempts?: number; intervalMs?: number; error?: (line: string) => void; };
