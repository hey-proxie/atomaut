import type { fetchClosingPullRequest } from "../claims/claim-provenance/closing-pull-request.ts";

/** Writes one piece of text to an output stream. */
export type TextWriter = (text: string) => void;

/** Reads a closed row's closing pull request, by the row's number. */
export type ClosingPrReader = (number: number) => ReturnType<typeof fetchClosingPullRequest>;

/** The counts the closed-rows line states: rows read, recovered from the timeline, carrying no claim event, and left out as NOT_PLANNED. */
export type ClosedRowCounts = { read: number; recovered: number; historical: number; notPlanned: number; };

/** The writers and the closing-pull-request reader the provenance report takes, each optional. */
export type ProvenanceDependencies = { closingPrFor?: ClosingPrReader; out?: TextWriter; stderr?: TextWriter; };

/** The two writers the verdict lines and the remedy summary print through. */
export type VerdictWriters = { out: TextWriter; stderr: TextWriter; };
