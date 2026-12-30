import type { ReviewRefusal } from "./review-tree/review-checkout.types.ts";

/** The facts a checkout's mismatch is judged from: the pull request, its tree, the head asked for, the head it is at, and whether it is there. */
export type CheckoutMismatchFacts = { pr: number; path: string; head: string; at: string; present: () => boolean; };

/** The pull request and tree a checkout is made for. */
export type CheckoutRequest = { pr: number; path: string; head: string; };

/** A made checkout: its tree and head, with the note its dependency step gave when there is one. */
export type CheckoutTree = { path: string; head: string; note?: string; };

/** A checkout's answer: the tree made, or the refusal to make it. */
export type CheckoutAnswer = CheckoutTree | ReviewRefusal;

/** An error that may carry the standard error text a program printed. */
export type StderrCarrier = { stderr?: unknown };
