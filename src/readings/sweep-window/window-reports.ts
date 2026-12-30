/** The row writes and ledger lines a window's state calls for, once each and never thrown into the claim that asked. */
import { FAILURE_LEDGER_FILE, recordFailures,SWEEP_WINDOW_RELEASED_KIND } from "../../failures/failure-ledger.ts";
import { stateEntryPath } from "../../host/host-config.ts";
import { gh } from "../../merge-guard/lookups.ts";
import { rows } from "../../plugins/rows.ts";
import { REPO } from "../../project/project-identity.ts";
import type { ReportLine, ReportOneSweepInput, ReportSweepWindowsOptions, SweepRow, WriteAction } from "../sweep-window.types.ts";
import { OVERRUN_ADVICE, OVERRUN_MARKER, STALLED_MARKER, stateOf,SWEEP_CI_BOX_MINUTES, SWEEP_PR_OPEN_MINUTES } from "./window-state.ts";

const stalledText = (sweep: SweepRow): string => `${STALLED_MARKER}\n**Sweep window: STALLED.** #${sweep.number} declares a \`Sweep:\` and has had no open pull request for ${SWEEP_PR_OPEN_MINUTES} minutes since its claim. `
  + `Its freeze still holds and its ${SWEEP_CI_BOX_MINUTES}-minute CI box starts at the deadline for opening one: open the pull request, or release the row.`;
const overrunText = (sweep: SweepRow): string => `${OVERRUN_MARKER}\n**Sweep window: OVERRUN.** #${sweep.number} spent its ${SWEEP_CI_BOX_MINUTES}-minute CI box, so its window is RELEASED and other claims on its area are no longer refused. `
  + `${OVERRUN_ADVICE}. Recorded as \`${SWEEP_WINDOW_RELEASED_KIND}\`.`;

/**
 * THE ROW WRITES a window's state calls for, once each: `stalled` is a comment on the row; `overrun` is a comment (the holder's notice) and a `sweep-window-released` line in the
 * failure ledger, a count that is no class and no repeat. A report is a ROW WRITE, not an order -- nobody is woken. The marker comment is what keeps it to one however many claims ask.
 * @param sweeps the claimed sweep rows to report on
 * @param options the time, repo, run and seams of the row writes
 * @param options.now the time to judge the windows at, in ms
 * @param options.repo the tracker repository the rows are in
 * @param options.run runs a `gh` call and returns its output
 * @param options.io the seams of the row writes, the live ones when omitted
 */
export function reportSweepWindows(sweeps: SweepRow[], { now, repo: repository = REPO, run = gh, io = {} }: ReportSweepWindowsOptions): void {
  const { comment = (row, body) => void rows().commentOnIssue({ repo: repository, issue: row, body, run }), record = recordFailures,
    logPath = () => stateEntryPath(FAILURE_LEDGER_FILE), report = (line) => process.stderr.write(`${line}\n`) } = io;
  for (const sweep of sweeps) reportOneSweep(sweep, { now, repo: repository, writes: { comment, record, logPath, report } });
}

function reportOneSweep(sweep: SweepRow, { now, repo, writes }: ReportOneSweepInput): void {
  const { comment, record, logPath, report } = writes;
  const state = stateOf(sweep, now);
  if (state === "stalled" && !sweep.reported.stalled) attempt(`report #${sweep.number} stalled`, () => comment(sweep.number, stalledText(sweep)), report);
  if (state !== "overrun" || sweep.reported.overrun) {
    return;
  }

  attempt(`record #${sweep.number}'s overrun`, () => record({ logPath: logPath(), events: [{ classKey: SWEEP_WINDOW_RELEASED_KIND, ref: `${repo}#${sweep.number}` }], now }), report);
  attempt(`tell #${sweep.number}'s holder it overran`, () => comment(sweep.number, overrunText(sweep)), report);
}

/**
 * One report, never throwing into the claim that asked: a failed write is one stderr line, and the next ask (the marker is absent) tries again.
 * @param what the report's name, for the stderr line
 * @param write the row write or ledger append to make
 * @param report where the stderr line goes
 */
export function attempt(what: string, write: WriteAction, report: ReportLine): void {
  try {
    write();
  } catch (error) {
    report(`sweep-window: could not ${what} (${String((error as Error).message).split("\n", 1)[0]}); the next claim tries again`);
  }
}
