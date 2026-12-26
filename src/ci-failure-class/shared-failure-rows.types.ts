import type { SharedFailureRowRead } from "../plugins/contracts/code-host-rows-classes.types.ts";
import type { RedPr, Run } from "./shared-failure-groups.types.ts";

/** One incident row of a shared failure, as the code host reads it. */
export type IncidentRow = SharedFailureRowRead;
/** Writes one line of the tick's log. */
export type LogWriter = (line: string) => void;
/** The inputs of {@link refreshFixed}: the gh reader, the log, the clock and the open red pull requests. */
export type RefreshFixedOptions = { run: Run; log: LogWriter; nowMs?: number; open?: readonly RedPr[] };
/** What {@link refreshFixed} gives back: the pull requests refreshed, and the ones whose refresh was refused. */
export type RefreshFixedResult = { refreshed: string[]; refused: string[] };
/** The state of one refresh pass over the closed incident rows. */
export type RefreshScope = { open: readonly RedPr[]; run: Run; log: LogWriter; nowMs: number; refreshed: string[]; refused: string[] };
/** The victims of one incident row that were late, and the ones whose refresh was refused, with what the row stamp needs. */
export type StampInput = { late: string[]; failed: string[]; run: Run; log: LogWriter; nowMs: number };
/** A pull request that closed an incident row, by its number and repository. */
export type ClosedPrRef = { number: number; repo?: string };
/** The inputs of the late victims of a fix: the incident row's check, the open red pull requests and the fix's merge instant. */
export type LateVictimsOptions = { open: readonly RedPr[]; mergedAt: number; run: Run };
/** The inputs of {@link recordIncident}: the gh reader and the log. */
export type RecordIncidentOptions = { run: Run; log: LogWriter };
/** The open and closed incident rows of a tick, and the clock. */
export type StandingInput = { open: readonly IncidentRow[]; closed: readonly IncidentRow[]; nowMs: number };
/** A reference to an issue or pull request as `owner/repo#number`, split into its repository and number. */
export type ParsedRef = { repo: string; number: number };
/** The inputs of reading when a closed pull request merged: the pull request and the run it is read for. */
export type ClosedPrReadInput = { pr: ClosedPrRef; run: Run };
