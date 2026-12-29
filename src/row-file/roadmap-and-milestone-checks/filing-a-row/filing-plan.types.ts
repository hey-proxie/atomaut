import type { BlastVerdict } from "../../../trunk/blast-radius.types.ts";
import type { Tracker } from "../../issue-body-and-region-checks.types.ts";

/** The facts a filing is made from once its tracker is chosen: the body, the session and the tracker. */
export type FilingFacts = { body: string; session: string; tracker: Tracker; };

/** The body and session a filing is checked with, or the refusal that stops it. */
export type CheckedFiling = { refusal: string; } | { body: string; session: string; };

/** The outcome of the checks before the lanes: the refusal, or the blast radius verdict that passed. */
export type BlastCheck = { refusal: string; } | { blast: BlastVerdict; };

/** The facts of a planned row that the lanes and the blast radius were judged for. */
export type PlanParts = FilingFacts & { blast: BlastVerdict; laneLabels: string[]; };

/** A filing's facts with its lane labels, from which the create call's arguments are made. */
export type LabelledFiling = FilingFacts & { laneLabels: string[]; };
