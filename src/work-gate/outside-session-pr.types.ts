import type { DeclaredIdentities } from "../review/review-trust.ts";

/** A classed-OUTSIDE pull request as the signal and its named reading state it: the number, the author's login and the session its label names. */
export type SessionPrOutside = { number: number; author: string; session: string; };

/** The seams of `sessionPrOutsideNow`: the flag's reading, the gate's pull requests (`null` when unread) and the declared identities. */
export type SessionPrOutsideSeams = { on: boolean; prs: any[] | null; declared: DeclaredIdentities; };
