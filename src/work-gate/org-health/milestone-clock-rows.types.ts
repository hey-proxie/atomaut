import type { adopterRowKind } from "./milestone-clock-rows.ts";
import type { notBeforeDate } from "../../holds/waiting-condition.ts";

/** The inputs of `milestoneClockFact`: the open rows and pull requests the tick read, the clock and the declaration. */
export type MilestoneClockInput = { openRowsRead: any[] | null; prsRead: any[] | null; keyedPrsRead?: any[]; now: number; declaration?: Parameters<typeof adopterRowKind>[1]; };

/** A project's declaration, read for whether it says which repositories reach an adopter. */
export type AdopterFacingDeclaration = { dora: { repo: string; releasablePaths: string[]; adopterFacing?: boolean; }[]; };

/** The project's declaration as `adopterRowKind` reads it: its code and `dora` entries, with the adopter doc prefixes. */
export type AdopterRowDeclaration = { code: { key: string; repo: string; }[]; dora: { repo: string; releasablePaths: string[]; adopterFacing?: boolean; adopterDocs?: string[]; }[]; };

/** The project's declaration as `orgEntryReason` reads it: its code and `dora` entries. */
export type OrgEntryDeclaration = { code: { key: string; repo: string; }[]; dora: { repo: string; releasablePaths: string[]; adopterFacing?: boolean; }[]; };

/** Whether a row is adopter-facing: the kind, whether its Region was unreadable, and the reason for an org row. */
export type AdopterRowKind = { kind: "adopter" | "org"; unreadable: boolean; because: string | null; };

/** The inputs of `dateHeldState`: the row's number, creation time, body and lane. */
export type DateHeldInput = { number: number; createdAt: number | null; body: Parameters<typeof notBeforeDate>[0]; lane: string | undefined; };

/** The inputs of `findingState`: the row's number, creation time, the idle finding and the lane. */
export type IdleFindingStateInput = { number: number; createdAt: number | null; finding: { kind: string; reason: string; }; lane: string | undefined; };

/** Words for what an idle finding owes, given the finding's suffix. */
export type ClockOwesText = (suffix: string) => string;
