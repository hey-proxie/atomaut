import type { Keywords } from "../../../plugins/contracts/tracker-records.types.ts";
import type { PullDeclared } from "../../board-view/pull-requests/pull-declared.types.ts";
import type { PlanStep } from "../../board-view/steps/plan-steps.types.ts";
import type { Declaration } from "../../ticket-source/ticket-references.types.ts";

/** One merged pull request's body, read: its address, what the body declares of the ticket (null for nothing), and the step its `Part-of:` line names (HEY-353). */
export type ReadDeclaration = Readonly<{ url: string; declaration: Declaration | null; partOf?: PlanStep }>;

/** A merged pull request that is only a part of a step: what remains, and that step. */
export type Part = Readonly<{ remains: string; partOf: PlanStep }>;

/** A partial declaration: its words and what remains. */
export type PartialDeclaration = Extract<Declaration, { kind: "partial" }>;

/** The pull count and keywords a blocker's declaration is read with. */
export type BlockerDeclarationRead = { pullCount: number; keywords: Keywords };

/** A declaration a pull request records on a run, with the words that close it. */
export type RecordedDeclaration = { declared: PullDeclared; closing: string; isFromOutcome?: boolean };
