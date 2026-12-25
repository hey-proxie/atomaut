/** A function that runs `gh` with its arguments and returns its stdout. */
export type GhRunner = (ghArguments: string[]) => string;

/** Where the decision's warning lines go; the default is the console. */
export type DecideWarnSeams = { log?: (line: string) => void; };

/** The pull request a decision reads: its number, its labels, and how many check runs its head has. */
export type DecideAndWarnInput = { number: string | number; labels: string[]; checkRunCount: number; };

/** The facts the sweep decision reads, with the names a refusal gives. */
export type SweepDecisionInput = { labels: string[]; checkRunCount: number; holdReason?: string | null; parity?: string; parityOwner?: string; reviewedBy?: string[]; };

/** The names an off-parity refusal gives: the parity owner when known, and the sessions that reviewed it. */
export type ParityViolationInput = { parityOwner?: string; reviewedBy: string[]; };

/** Why the sweep does not arm a pull request, or `clear` when nothing holds it. */
export type Refusal = { kind: "clear"; } | { kind: "refused" | "ejected" | "held" | "cannot-ask"; why: string; } | { kind: "open-blocker"; why: string; blockers: number[]; } | { kind: "cross-repo-red"; why: string; files: string[]; } | { kind: "deliberate"; why: string; };

/** A refusal that holds the pull request: every kind of `Refusal` except `clear`. */
export type HeldRefusal = Exclude<Refusal, { kind: "clear"; }>;

/** The pull request whose refusal is asked before it is armed: its number, repository, author, body and runner. */
export type RefusalBeforeArmingInput = { number: string; repo: string; author: string; prBody: string | null; run?: GhRunner; };

/** The same asks, once authorship is clear: the runner is resolved beforehand, and the raw run may be absent. */
export type AfterAuthorshipInput = { number: string; repo: string; author: string; prBody: string | null; run: GhRunner | undefined; runner: GhRunner; };

/** The input of the skip step: the refusal, the decision it may skip, and the failures it collects. */
export type SkipIfHeldInput = { number: string; repo: string; arm: boolean; reason: string; refusal: Refusal; failed: string[]; };

/** The input of the refusal report: the pull request, the refusal, and the failures it collects. */
export type ReportRefusalInput = { number: string; repo: string; refusal: HeldRefusal; failed: string[]; };
