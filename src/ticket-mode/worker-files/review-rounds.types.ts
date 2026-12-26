/** `answersReview` marks a round that answers a review: it is told what to do with a finding it cannot meet, and may end `working` to ask. */
export type Round = Readonly<{ title: string; opening: string; steps: string; reviewed: string; answersReview?: true }>;

/** What the review round dispatch reads: the `who` line, the round flags `standoff`, `asked` and `decisions`, the `feedback` and `conflict` the round answers and the `prReview` skill. */
export type ReviewRoundBound = Readonly<{ who: string; standoff: boolean; feedback: string | undefined; asked: boolean; decisions: boolean; conflict: string | undefined; prReview: string | null; }>;

/** Why a review round asks for a change: who, the reason, and the merge and review state. */
export type RoundReason = { who: string; why: string; merge: string | null; prReview: string | null; check?: string | null; title?: string };

/** The merge, check and review state a review round reads. */
export type RoundChecks = { merge: string | null; check: string | null; prReview: string | null };

/** A round's feedback: who gave it, and any conflict. */
export type RoundFeedback = { who: string; conflict: string | undefined; feedback: string | undefined; prReview: string | null };
