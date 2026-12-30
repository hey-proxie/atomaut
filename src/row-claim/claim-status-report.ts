/**
 * Prints a row's status and its back-to-back (B4) report: the claim, the file overlaps and the holders a claim would meet, as the operator reads them.
 */
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { homeProjectDeclaration, PROJECT_DECLARATION_PATH } from "../project/project-config.ts";
import { REPO } from "../project/project-identity.ts";
import { readSweepWindows } from "../readings/sweep-window/claimed-sweeps.ts";
import { sweepFreezeOf } from "../readings/sweep-window/verdicts.ts";
import { b4Refusal, chairmanYieldVerdict, claimedRegionsVerdict, claimedRowsUnread, lookupChairmanRows, lookupEmergencyRows, prLabel, walkedNames } from "./claim-b4-eligibility.ts";
import type { B4Ask } from "./claim-b4-eligibility.types.ts";
import { claimedObjects, claimStatus, fetchClaimComments } from "./claim-record-reading.ts";
import type { ClaimedObjects } from "./claim-record-reading.types.ts";
import { recordCheckSafely, recordClaimRefusal } from "./claim-refusal-and-check-logs.ts";
import type { CheckReachability } from "./claim-refusal-and-check-logs.types.ts";
import { fetchLabels, trackerSpelling } from "./claim-release-and-decline.ts";
import { claimGh } from "./claim-runners-and-vocabulary.ts";
import type { Tracker } from "./claim-runners-and-vocabulary.types.ts";
import type { B4Reads, ChairmanRowsDependencies, ChairmanRowsRead, ChairmanYieldInputs, ClaimedB4Row, ClaimedHalfDependencies, ClaimedHalfInputs, ClaimedReads, ClaimedRowPrint, EmergencyRowsDependencies, EmergencyRowsRead, OtherPr, SpawnFailure, StatusFacts, StatusRecord, TrackerLookup, TrackerStatusInputs, UnclaimedRow } from "./claim-status-report.types.ts";
import { fileOverlapReason, lookupOpenPrFiles } from "./file-overlap-rule.ts";
import { lookupClaimedRegions, lookupMyRegionFiles } from "./file-overlap-rule/region-reads.ts";
import type { TrackerDeclaration } from "./index.types.ts";
import { lookupIssueBody } from "./template-fields-rule.ts";

/**
 * The row is read in the tracker `trackerKey` names, the first one by default. It is its own function for a second tracker, because the unclaimed branch of `renderStatus` is pinned to read the first tracker's B4 literally.
 * The recorded branch and worktree come from the claim comment, the same resolution `declineRow` uses, so the two cannot disagree about which directory a claim is holding open.
 * @param issueNumber the row
 * @param trackerKey the tracker key the command named
 */
export function runStatus(issueNumber: number, trackerKey: string = "") {
  const found = trackerFor(trackerKey);
  if (found.ok) {readAndRenderStatus(issueNumber, trackerKey, found.tracker);}
  else {reportUndetermined(found.reason);}
}

function reportUndetermined(reason: string) {
  process.stderr.write(`COULD NOT DETERMINE: ${reason}\n`);
  recordClaimRefusal(reason);
  process.exitCode = 2;
}

function readAndRenderStatus(issueNumber: number, trackerKey: string, tracker: Tracker) {
  try {
    renderReadStatus(issueNumber, trackerKey, tracker);
  } catch (error) {
    reportUndetermined((error as Error).message);
  }
}

function renderReadStatus(issueNumber: number, trackerKey: string, tracker: Tracker) {
  const { repo } = tracker;
  const { labels, title } = fetchLabels(issueNumber, { repo });
  const body = lookupIssueBody(issueNumber, { run: claimGh, repo });
  const recorded = claimedObjects({ labels, comments: fetchClaimComments(issueNumber, { repo }) });
  if (trackerKey !== "") {
    renderTrackerStatus(tracker, { issueNumber, title, status: claimStatus(labels), body, recorded });
    return;
  }
  renderStatus(issueNumber, { title, status: claimStatus(labels) }, { body, recorded });
}

/**
 * The tracker a key names, or a refusal that lists what is declared: never a fallback to the first, which is how a row number in the wrong repository would be read as the right one without an error.
 * @param key the tracker key the command named
 * @param declaration the project's declaration; defaults to this checkout's
 * @param declaration.tracker the trackers the project declares
 * @returns the tracker, or the refusal
 */
export function trackerFor(key: string, declaration: TrackerDeclaration = homeProjectDeclaration()): TrackerLookup {
  const found = declaration.tracker.find((tracker) => tracker.key === key);
  if (found) return { ok: true, tracker: found };
  const declared = declaration.tracker.map((tracker) => (tracker.key === "" ? "the empty key" : `\`${tracker.key}\``)).join(", ");
  return { ok: false, reason: `no tracker with key \`${key}\` is declared in ${PROJECT_DECLARATION_PATH} (declared: ${declared}); `
    + "nothing is defaulted to another tracker's row of the same number" + undeclaredKeyHint(key, declaration) };
}

/**
 * A key that is not declared but is a declared repository's `owner/repo`, name or owner means a caller who knows the repository and not the key. An exact `owner/repo` names one tracker and is the only thing named; otherwise every tracker whose name or owner matches is listed and none is picked, because an owner can own two declared repositories.
 * @param key the key the caller gave
 * @param declaration the project's declaration
 * @param declaration.tracker the trackers the project declares
 * @returns "; …", or "" when no declared repository matches the key
 */
export function undeclaredKeyHint(key: string, declaration: TrackerDeclaration): string {
  const exact = declaration.tracker.filter((tracker) => tracker.repo === key);
  const matches = exact.length > 0 ? exact : declaration.tracker.filter((tracker) => {
    const [owner, name] = tracker.repo.split("/", 2);
    return key === owner || key === name;
  });
  if (matches.length === 0) return "";
  return `; \`${key}\` names a declared repository: ${matches.map((tracker) => trackerSpelling(tracker)).join(", and ")}`;
}

/**
 * `renderStatus` for a row of a tracker that is not the first: the same three-state answer and the same B4, named `<key>#<n>` so two trackers' row 7 read as two rows. The reachability read is left out and said to be, since `row-reachability.ts` reads the first tracker's rows and would answer about the wrong one. The log entry carries the key, so it is never taken for the first tracker's `check`.
 * @param tracker the tracker the row is in
 * @param given the row's facts
 * @param given.issueNumber the row
 * @param given.title the row's title
 * @param given.status the row's claim status
 * @param given.body the row's raw body, `null` on a failed lookup
 * @param given.recorded the branch and worktree the claim recorded
 */
export function renderTrackerStatus(tracker: Tracker, { issueNumber, title, status, body, recorded }: TrackerStatusInputs) {
  const filedBy = filedByText(body);
  if (!status.claimed) {
    renderTrackerUnclaimed(tracker, { issueNumber, title, filedBy });
    return;
  }
  printClaimedRow({ subject: `${tracker.key}#${issueNumber}`, title, filedBy, status, recorded });
  recordCheckSafely({ issueNumber, tracker: tracker.key, claimed: true, started: status.started, sessions: status.sessions, reachability: null });
}

function filedByText(body: string | null): string {
  return body === null ? "(could not read body)" : filedByLine(body) ?? "unrecorded";
}

function renderTrackerUnclaimed(tracker: Tracker, { issueNumber, title, filedBy }: UnclaimedRow) {
  const name = `${tracker.key}#${issueNumber}`;
  process.stdout.write(`UNCLAIMED -- ${name} "${title}" -- Filed-by: ${filedBy}\n`);
  process.stdout.write(`REACHABILITY: not run for ${name} -- \`row-reachability.ts\` reads the first tracker's rows only, so its answer would be about another row (#2617).\n`);
  reportB4(issueNumber, { repo: tracker.repo });
  process.exitCode = 0;
  recordCheckSafely({ issueNumber, tracker: tracker.key, claimed: false, started: false, sessions: [], reachability: null });
}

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

/**
 * Prints a claimed row's state, its session, and the branch and worktree the claim recorded, so a session weighing whether to escalate can tell a portable claim from a held one before it tries `git worktree add` on the branch name, and can see from the board whether a local directory is holding the row open.
 * @param line the row's printed fields
 * @param line.subject what the line names
 * @param line.title the row's title
 * @param line.filedBy who filed the row
 * @param line.status the row's claim status
 * @param line.recorded the branch and worktree the claim recorded
 */
export function printClaimedRow({ subject, title, filedBy, status, recorded }: ClaimedRowPrint): void {
  const by = status.sessions.length > 0 ? status.sessions.join(", ") : "someone (no session label yet)";
  const state = status.started ? "STARTED" : "DISPATCHED (not started)";
  process.stdout.write(`${state} by ${by}${recordedSuffix(recorded)} -- ${subject} "${title}" `
    + `-- Filed-by: ${filedBy}\n`);
  process.exitCode = 1;
}

function recordedSuffix({ branch, worktree }: ClaimedObjects): string {
  const branchSuffix = branch ? `, branch ${branch}` : "";
  const worktreeSuffix = worktree ? `, worktree ${worktree}` : "";
  return `${branchSuffix}${worktreeSuffix}`;
}

/**
 * The `Filed-by: <session>` line `row-file.ts` writes, a literal line match only. Older prose ("Filed by `orchestrator`") is never inferred as this: such a row reads `unrecorded`.
 * @param body the row's raw body
 * @returns the session named, or `null` when absent
 */
export function filedByLine(body: string): string | null {
  const match = /^Filed-by:\s*(.+)$/m.exec(body);
  return match ? match[1].trim() : null;
}

/**
 * Renders the three-state read `claimStatus` makes possible, shared by `--row=` and `check`. A boolean
 * "claimed" cannot express the state #176 is about -- see the file header.
 *
 * UNCLAIMED IS NOT THE SAME AS STARTABLE (#177), and the labels cannot tell you which. Three rows on
 * 2026-09-07 were `ready`, not `fleet-gated`, correctly classified, and unstartable: one held by an
 * unmerged branch, one whose step 1 could not reproduce on `main`, and one whose SUBJECT existed on a
 * single open PR and nowhere else. A worker should learn that here rather than at step 1, which is where
 * the evening goes -- so an unclaimed row also gets `reportReachability`'s answer, REPORTED, NEVER
 * ENFORCED: the exit code below is untouched, because the inference is coarse (the blocking PR may land
 * in ten minutes, or the worker may mean to build on that branch) and a check that refuses a claim on it
 * would be bypassed and then not consulted at all.
 *
 * @param issueNumber the number
 * @param row the row's title and claim status
 * @param row.title the string
 * @param row.status the object with `claimed`, `started`, `sessions`, and 2 more
 * @param read
 *   `body` is the row's raw body, for #771's `Filed-by:` line -- `null` on a failed lookup, printed
 *   distinctly from a genuinely absent line (CANNOT_ASK is not "unrecorded"). `recorded` is #987's
 *   branch/worktree, resolved from the claim comment rather than from `status`'s labels; bundled with
 *   `body` rather than added as a fifth parameter, per this repo's own argument-object convention.
 * @param read.body `body` is the row's raw body, for #771's `Filed-by:` line -- `null` on a failed lookup, printed distinctly from a genuinely absent line (CANNOT_ASK is not "unrecorded").
 * @param read.recorded `recorded` is #987's branch/worktree, resolved from the claim comment rather than from `status`'s labels
 * B4, read-only, is printed after reachability, since reachability says whether the work can start at all and B4 whether the claim will be allowed.
 * Filed-by is printed for both branches, since who filed a row is a fact about the row, whether or not it is claimed.
 */
export function renderStatus(issueNumber: number, { title, status }: StatusFacts, { body, recorded }: StatusRecord) {
  const filedBy = filedByText(body);
  if (!status.claimed) {
    renderUnclaimed(issueNumber, title, filedBy);
    return;
  }
  printClaimedRow({ subject: `#${issueNumber}`, title, filedBy, status, recorded });
  recordCheckSafely({ issueNumber, claimed: true, started: status.started, sessions: status.sessions,
    reachability: null });
}

function renderUnclaimed(issueNumber: number, title: string, filedBy: string) {
  process.stdout.write(`UNCLAIMED -- #${issueNumber} "${title}" -- Filed-by: ${filedBy}\n`);
  process.exitCode = 0;
  const reachability = reportReachability(issueNumber);
  reportB4(issueNumber);
  recordCheckSafely({ issueNumber, claimed: false, started: false, sessions: [], reachability });
}

/**
 * Runs the reachability report as a separate process. It is not imported, since it walks every remote ref and shells `git` dozens of times, and a slow claim tool is one people stop running before claiming.
 * Its failure is not this command's failure: swallowing the reachability error keeps "could not tell whether it is startable" from reading as "could not tell whether it is claimed". The exit code is never touched here.
 * @param issueNumber the row
 * @returns the verdict's exit code (`null` when the spawn itself failed) and its output
 */
export function reportReachability(issueNumber: number): CheckReachability {
  try {
    return { code: 0, output: runReachability(issueNumber) };
  } catch (error) {
    return failedReachability(error);
  }
}

function runReachability(issueNumber: number): string {
  const out = execFileSync("node",
    [fileURLToPath(new URL("../row-reachability.ts", import.meta.url)), String(issueNumber)],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  process.stdout.write(out);
  return out;
}

function failedReachability(error: unknown): CheckReachability {
  const spawned = (error as SpawnFailure);
  const output = `${spawned.stdout ?? ""}${spawned.stderr ?? ""}`;
  process.stdout.write(output);
  return { code: typeof spawned.status === "number" ? spawned.status : null, output };
}
