import type { Approval } from "../pull-arm-route.types.ts";

/** The options a decision's text is written from: how the head is approved, and whether a hand hold ends with the arm. */
export type DecisionOptions = Readonly<{ approval: Approval; endsHandHold: boolean }>;
