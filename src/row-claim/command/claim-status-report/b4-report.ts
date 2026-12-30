/**
 * B4 on the read path: the sentences `check` prints for the open pull requests and the claimed rows, without writing anything.
 */

import { REPO } from "../../../project/project-identity.ts";
import { readSweepWindows } from "../../../readings/sweep-window/claimed-sweeps.ts";
import { sweepFreezeOf } from "../../../readings/sweep-window/verdicts.ts";
import { claimGh } from "../../claim-runners-and-vocabulary.ts";
import { b4Refusal, chairmanYieldVerdict, claimedRegionsVerdict, claimedRowsUnread, lookupChairmanRows, lookupEmergencyRows, prLabel, walkedNames } from "../../overlap/claim-b4-eligibility.ts";
import type { B4Ask } from "../../overlap/claim-b4-eligibility.types.ts";
import { fileOverlapReason, lookupOpenPrFiles } from "../../overlap/file-overlap-rule.ts";
import { lookupClaimedRegions, lookupMyRegionFiles } from "../../overlap/file-overlap-rule/region-reads.ts";
import type { B4Reads, ChairmanRowsDependencies, ChairmanRowsRead, ChairmanYieldInputs, ClaimedB4Row, ClaimedHalfDependencies, ClaimedHalfInputs, ClaimedReads, EmergencyRowsDependencies, EmergencyRowsRead, OtherPr } from "./b4-report.types.ts";

/**
 * #1063: the lookup, the verdict and the printing, in one exported unit -- because MUTATION FOUND THE
 * WIRING UNHELD. `b4Lines` was covered four ways and `if (b4.length > 0) process.stdout.write(...)` at the
 * call site was **0 red**: the function could be perfect and never reached.
 *
 * That is the shape this session has now hit three times in its own work -- the seam driven, the call site
 * not -- so the printing moved in here where a spy can hold it. **What remains unheld is one line**:
 * `renderStatus`'s call to this function. Each extraction moves the unheld surface up one level rather
 * than removing it, and saying which line is left is the honest end of that regress.
 *
 * #2617: `repo` is the TRACKER the row lives in. It reaches the Region read and tells B4 whose rows a `Closes` names; the pull requests it
 * compares against are every declared code repository's regardless.
 *
 * @param issueNumber the number
 * @param [dependencies]
 * @param dependencies.write the function
 * @param dependencies.repo #2617: `repo` is the TRACKER the row lives in.
 * @param dependencies.mine the function
 * @param dependencies.others the function
 * @param dependencies.claimed the function
 * @param dependencies.sweeps the function
 * @param dependencies.chairmanRows the function
 * @param dependencies.emergencyRows the function
 * There is no emptiness guard, because the lines are never empty: a dead guard reads as a live one.
 * The claimed-row half is asked only when the first half could be asked; a failed read there has already said inconclusive.
 * A yield replaces the verdict, not the notes: `lines[0]` is the verdict, and what follows it is true either way.
 */
export function reportB4(issueNumber: number, dependencies: B4Reads = {}) {
  const write = dependencies.write ?? ((text: string) => process.stdout.write(text));
  const mine = dependencies.mine ?? lookupMyRegionFiles;
  const others = dependencies.others ?? lookupOpenPrFiles;
  const myFiles = mine(issueNumber, { repo: dependencies.repo });
  const otherPrs = others({ trackerRepo: dependencies.repo });
  const lines = b4Lines(myFiles, otherPrs, issueNumber);
  const shown = myFiles === null || otherPrs === null ? lines : addClaimedHalf(lines, { issueNumber, myFiles, otherPrs, dependencies });
  write(`${shown.join("\n")}\n`);
}

function addClaimedHalf(lines: string[], { issueNumber, myFiles, otherPrs, dependencies }: ClaimedHalfInputs): string[] {
  const reads = readClaimedHalf(dependencies);
  const yielded = chairmanYieldLine({ myFiles, issueNumber, openPrs: otherPrs, reads, repo: dependencies.repo, chairmanRows: chairmanRowsOf(dependencies), emergencyRows: emergencyRowsOf(dependencies) });
  if (yielded === null) return [...lines, claimedB4Line(myFiles, { issueNumber, openPrs: otherPrs }, reads)];
  return [yielded, ...lines.slice(1)];
}

/**
 * #3475: `check`'s sentence for the claimed-row half of B4: refused, could-not-ask, or clear -- the claim's own verdict, read-only.
 * The asking row's own `blockedBy` edge is not read: the claim refuses on an open one before it gets to B4, so it never reaches here.
 * @param myFiles this row's changed files, as `check` sees them
 * @param asked the row and the pull requests
 * @param asked.issueNumber the row's number
 * @param asked.openPrs the open pull requests B4's Region verdict reads
 * @param reads made once by {@link readClaimedHalf} (#4799)
 * @param reads.claimed the ClaimedRows or literal
 * @param reads.sweeps the list of SweepRow or literal
 * @returns
 */
export function claimedB4Line(myFiles: string[], { issueNumber, openPrs }: ClaimedB4Row, reads: ClaimedReads): string {
  if (reads.claimed === null) return claimedRowsUnread("`row-claim claim` refuses on it.");
  const { claimed, sweeps } = reads;
  const reason = myFiles.length === 0 ? null : sweepFreezeOf({ myFiles, issueNumber, sweeps }) ?? claimedRegionsVerdict(myFiles, claimed, { issueNumber, openPrs });
  return reason ? `B4 REFUSES THIS CLAIM: ${reason}` : "B4: no row already claimed holds any file in this row's Region.";
}

/**
 * #4799: `check`'s sentence for a PRIORITY row that B4 would refuse and the claim now lets past (a11ign#4793, or #989 for an emergency row), or `null` when the claim
 * would refuse it too, or there is nothing to refuse. It is the claim's own decision ({@link chairmanYieldVerdict}) over the reads `check` made, so what is printed is
 * what the claim does: a label somebody else added, an unreadable history and a second priority row all come back as `null`, and the lines are then exactly what they were.
 * An unread claimed list refuses the claim before a yield is asked, since the priority history is not worth a round trip to learn nothing.
 * @param given the reads `check` made
 * @param given.myFiles this row's Region files
 * @param given.issueNumber the row
 * @param given.openPrs the other open pull requests
 * @param given.reads the claimed rows and the sweeps read for them
 * @param given.repo the tracker the row lives in
 * @param given.chairmanRows the rows the chairman labelled
 * @param given.emergencyRows the rows whose emergency the gate honours
 */
export function chairmanYieldLine({ myFiles, issueNumber, openPrs, reads, repo, chairmanRows, emergencyRows }: ChairmanYieldInputs): string | null {
  if (reads.claimed === null) return null;
  const made = { claimed: reads.claimed, chairmanRows, emergencyRows, sweepFreeze: (files: string[]) => sweepFreezeOf({ myFiles: files, issueNumber, sweeps: reads.sweeps }) };
  const ask: B4Ask = { myFiles, otherPrFiles: openPrs, issueNumber, run: claimGh, repo: repo ?? REPO, made };
  const refusal = b4Refusal(ask);
  if (refusal === null) return null;
  const { reason, walked, emergency } = chairmanYieldVerdict(ask, refusal);
  if (reason !== null) return null;
  const by = emergency === null ? "the chairman's row (a11ign#4793)" : `the emergency row for ${emergency} (agent-org#989)`;
  return `B4: yields to ${by}; would walk past ${walkedNames(walked)}`;
}

/**
 * Whose `priority:emergency` rows the gate honours, as `check` asks it: lazily, and only after a refusal, as {@link chairmanRowsOf} does for chairman rows. A caller that injects any other read supplies this one too, or gets none.
 * @param dependencies the reads, each optional
 * @param dependencies.repo the tracker the row lives in
 * @param dependencies.mine injected read of this row's Region files
 * @param dependencies.others injected read of the other open pull requests
 * @param dependencies.claimed injected read of the claimed rows
 * @param dependencies.chairmanRows injected read of the chairman's rows
 * @param dependencies.emergencyRows injected read of the emergency rows
 * @returns the emergency rows, or `null` when they cannot be read
 */
export function emergencyRowsOf(dependencies: EmergencyRowsDependencies): EmergencyRowsRead {
  const { repo, emergencyRows } = dependencies;
  if (emergencyRows !== undefined) return () => emergencyRows({ repo });
  const isReadsLive = dependencies.mine === undefined && dependencies.others === undefined && dependencies.claimed === undefined && dependencies.chairmanRows === undefined;
  return isReadsLive ? () => lookupEmergencyRows({ run: claimGh, repo: repo ?? REPO }) : () => null;
}

/**
 * Whose rows are the chairman's, as `check` asks it: lazily, and only after a refusal. A caller that injects any other read supplies them all, and one that injects nothing here has declared no history to read, which is today's refusal.
 * @param dependencies the reads, each optional
 * @param dependencies.repo the tracker the row lives in
 * @param dependencies.mine injected read of this row's Region files
 * @param dependencies.others injected read of the other open pull requests
 * @param dependencies.claimed injected read of the claimed rows
 * @param dependencies.chairmanRows injected read of the chairman's rows
 * @returns the chairman's rows, or `null` when they cannot be read
 */
export function chairmanRowsOf(dependencies: ChairmanRowsDependencies): ChairmanRowsRead {
  const { repo, chairmanRows } = dependencies;
  if (chairmanRows !== undefined) return () => chairmanRows({ repo });
  const isReadsLive = dependencies.mine === undefined && dependencies.others === undefined && dependencies.claimed === undefined;
  return isReadsLive ? () => lookupChairmanRows({ run: claimGh, repo: repo ?? REPO }) : () => null;
}

/**
 * #4799: the reads of B4's claimed-row half, made once and handed to both the sentence and the yield, so `check` asks the tracker one question and the two
 * agree on its answer. `sweeps` is read only for a list that was readable: an unread one has already said INCONCLUSIVE before a freeze is asked.
 * A caller that injects `claimed` supplies every read, so it reads no sweep unless it injects `sweeps` too.
 * @param dependencies the reads, each optional
 * @param dependencies.repo the tracker the row lives in
 * @param dependencies.claimed reads the claimed rows
 * @param dependencies.sweeps reads the sweep windows
 * @returns the claimed rows, and the sweeps read for them
 */
export function readClaimedHalf(dependencies: ClaimedHalfDependencies): ClaimedReads {
  const claimed = (dependencies.claimed ?? lookupClaimedRegions)({ repo: dependencies.repo });
  if (claimed === null) return { claimed, sweeps: null };
  const sweeps = (dependencies.sweeps ?? (dependencies.claimed === undefined ? readSweepWindows : () => []))({ repo: dependencies.repo });
  return { claimed, sweeps };
}

/**
 * #1063: B4'S OWN VERDICT, ON THE READ PATH -- pure, so both outcomes are drivable.
 *
 * `check` used to say "IT DOES NOT RUN B4" and mean it: the overlap rule lived only on the claim path, so
 * the command an agent runs to DECIDE whether to claim did not run the rule that decides whether the
 * claim is allowed. #1054 closed the half that could be closed honestly -- `check` reads the same declared
 * Region B4 reads, and its verdict NAMED the rule it was not running. This runs it.
 *
 * WHY THE PREDICTION WAS NOT ENOUGH. #1056's line inferred the refusal from "an OPEN PR holds a file".
 * B4 itself excludes `.changeset/` on both sides, surfaces an OPEN PR whose file list reads empty as a
 * diagnostic rather than folding it into "no conflict", and names the PR and the exact files. A reader got
 * a weaker, hand-derived answer from the command they run FIRST and the real one only by attempting the
 * write.
 *
 * READ-ONLY IS THE WHOLE CONSTRAINT, AND IT IS HELD BY CONSTRUCTION RATHER THAN BY ASSERTION -- said here
 * so the next reader does not go looking for the test. `fileOverlapReason` is pure over two lists;
 * `lookupOpenPrFiles` is one `gh pr list --json number,changedFiles,files`, paging REST only for a PR whose list
 * is short of its count (#1419). Neither writes, and neither can: there is
 * no write path in this function's import closure to assert the absence of. This is the READ standing in for the write, which
 * is the thing #1054 exists because it was not.
 *
 * A FAILED LOOKUP IS INCONCLUSIVE, NEVER "NO OVERLAP" -- `lookupOpenPrFiles` and `lookupMyRegionFiles`
 * both return `null` when they could not ask, and a null read here would otherwise print the same silence
 * as a clean one. That conflation is the defect this file's own `startability` refuses one level up.
 *
 * @param myFiles this row's declared Region, or null when it could not be read
 * @param otherPrFiles every
 *   other open PR, its files, its count (#1419), and the rows it declares it closes (#2101), or null. (#2617) `repo` and `repoKey` name a pull
 *   request of a repository other than the first
 * @param [rowNumber] the row this is being asked about (#2101), so its own pull request is
 *   excluded. `check` knows it and passes it; omitting it is the unconditional B4 of before.
 * The lines are never empty: a refusal, a could-not-ask and a clear each get their own sentence, so a clear reading is never printed as silence.
 * @returns the lines to print
 */
export function b4Lines(myFiles: string[] | null, otherPrFiles: OtherPr[] | null, rowNumber: number | null = null): string[] {
  if (myFiles === null || otherPrFiles === null) {
    return ["B4 COULD NOT BE ASKED: the open pull requests or this row's Region could not be read. "
      + "INCONCLUSIVE, not clear -- `row-claim claim` asks again and may refuse."];
  }
  const { reason, emptyOtherPrs } = fileOverlapReason(myFiles, otherPrFiles, { rowNumber: rowNumber ?? undefined });
  const lines = [reason ? `B4 REFUSES THIS CLAIM: ${reason}` : "B4: no open pull request holds any file in this row's Region."];
  if (emptyOtherPrs.length > 0) lines.push(emptyFileListNote(emptyOtherPrs));
  return lines;
}

function emptyFileListNote(emptyOtherPrs: (number | string)[]): string {
  return `  NOTE: ${emptyOtherPrs.map(prLabel).join(", ")} read as touching NO files. An open PR with an empty `
    + "file list is a stale reading, not a clean one -- B4's own #462 finding.";
}
