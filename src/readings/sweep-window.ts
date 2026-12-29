// @ts-check
import { FAILURE_LEDGER_FILE, recordFailures } from "../failures/failure-ledger.ts";
import { stateEntryPath } from "../host/host-config.ts";
import { REPO } from "../project/project-identity.ts";
import type { RecordOverrunRefusalOptions, SweepFilingAtFilingOptions, SweepFreezeAtClaimOptions } from "./sweep-window.types.ts";
import { readSweepWindows } from "./sweep-window/claimed-sweeps.ts";
import { sweepFilingReason, sweepFreezeOf, unread } from "./sweep-window/verdicts.ts";
import { attempt, reportSweepWindows } from "./sweep-window/window-reports.ts";

/** The failure-ledger kind of a claim REFUSED on a swept Region after the sweep's overrun notice: the release went wrong for the claim it let through. */
export const SWEEP_OVERRUN_KIND = "sweep-overrun";

/**
 * THE REFUSAL AFTER AN OVERRUN: a claim REFUSED on a swept Region whose sweep has already posted its overrun notice. The release was the guard working; a claim
 * the released area then turns away is the failure, so it is ONE `sweep-overrun` line, ref = the REFUSED row. The refusal is the one `row-claim` prints, read for the holder it
 * names (`overlaps the Region of #N`); a refusal that names no swept holder, or a holder with no notice on its row, writes nothing. Called at the final verdict, never by `check`.
 * Never throws into the claim that asked: a failed write is one stderr line, as for the row writes.
 * @param refusal the refusal the claim printed
 * @param options the claim's row, the reads, the clock and the ledger seams
 * @param options.issueNumber the number of the claim that was refused
 * @param options.reads where the sweep rows are read from, the live reads when omitted
 * @param options.now the time of the refusal, in ms
 * @param options.io the seams of the ledger write, the live ones when omitted
 */
export function recordOverrunRefusal(refusal: string, { issueNumber, reads = {}, now = Date.now(), io = {} }: RecordOverrunRefusalOptions): void {
  const named = /\boverlaps the Region of #(\d+)/.exec(refusal);
  if (named === null) return;
  const { record = recordFailures, logPath = () => stateEntryPath(FAILURE_LEDGER_FILE), report = (line) => process.stderr.write(`${line}\n`) } = io;
  attempt(`record #${issueNumber}'s refusal after #${named[1]}'s overrun`, () => {
    const holder = readSweepWindows(reads)?.find((sweep) => sweep.number === Number(named[1]));
    if (holder?.reported.overrun !== true) return;
    record({ logPath: logPath(), events: [{ classKey: SWEEP_OVERRUN_KIND, ref: `${reads.repo ?? REPO}#${issueNumber}` }], now });
  }, report);
}

/**
 * The claim's half: read, make the row writes the windows call for, then the verdict.
 * @param options the claim's files, number, reads, clock and ledger seams
 * @param options.myFiles the files the claim touches
 * @param options.issueNumber the number of the row being claimed
 * @param options.reads where the sweep rows are read from, the live reads when omitted
 * @param options.now the time to judge the windows at, in ms
 * @param options.io the seams of the row writes, the live ones when omitted
 */
export function sweepFreezeAtClaim({ myFiles, issueNumber, reads = {}, now = Date.now(), io }: SweepFreezeAtClaimOptions): string | null {
  if (myFiles.length === 0) return null;
  const sweeps = readSweepWindows(reads);
  if (sweeps !== null) reportSweepWindows(sweeps, { now, repo: reads.repo, run: reads.run, ...(io !== undefined && { io }) });
  return sweepFreezeOf({ myFiles, issueNumber, sweeps, now });
}

/**
 * `row-file`'s half: read, make the row writes the windows call for, then the verdict.
 * @param options the session, body, reads, clock and ledger seams of the filing
 * @param options.session the session that files the row
 * @param options.body the row's body, which names its Region
 * @param options.reads where the sweep rows are read from, the live reads when omitted
 * @param options.now the time to judge the windows at, in ms
 * @param options.io the seams of the row writes, the live ones when omitted
 */
export function sweepFilingAtFiling({ session, body, reads = {}, now = Date.now(), io }: SweepFilingAtFilingOptions): string | null {
  const sweeps = readSweepWindows(reads);
  if (sweeps === null) return `row-file: REFUSING to file -- ${unread("filing")} Nothing was filed.`;
  reportSweepWindows(sweeps, { now, repo: reads.repo, run: reads.run, ...(io !== undefined && { io }) });
  return sweepFilingReason({ session, body, sweeps, now });
}
