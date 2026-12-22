/**
 * Split out of `src/row-file/roadmap-and-milestone-checks.ts` so every part stays within 500 lines (max-lines burndown, module 35 declarations).,Moved: PROMOTE_FLAG, SOURCE_FILE, SPEC_MARKER, TEST_FILE_NAME, blastRadiusOf, claimableBodyRefusal, fileableBodyRefusal, filedInTracker, freshLabelsForWrite, hostDecisionDeps, moveOnBoardOf, moveTrackerStatus, optionNamed, promoteAndVerify, promoteArgvRefusal, promoteGate, promoteRefusalReason, promoteRow, promotionVerdict, raiseSpecReview, recordSpecLintRefusals, refusedFindings, requiresSpecBlock, roadmapWithoutParentRefusal, rowBodyOf, setPromotedLabels, setStatusOnBoardOf, specLintPromotionReason, undeclaredReleaseRefusal, unmovedStatus, unreadLabelsRefusal, verifyPromotion, writeLabelSet, writePromotion, writePromotionLabels. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { templateFieldsReason } from "../row-claim/template-fields-rule.ts";
import { moveProjectStatus, fetchLabels as fetchIssueLabels } from "../row-claim.ts";
import { PROJECT_NUMBER } from "../board-snapshot.ts";
import { rows } from "../plugins/rows.ts";
import { REPO } from "../project-identity.ts";
import { regionPathTokens, splitRegionEntry } from "../region-paths.ts";
import { blastRadiusGate, ghBlastReads, type BlastVerdict } from "../blast-radius.ts";
import { homeHostConfig, primarySettingsOf, stateEntryPath } from "../host-config.ts";
import {
  decisionLogPathFrom, decisionSwitchesPath, type DecisionDeps,
} from "../decision-provider.ts";
import { FAILURE_LEDGER_FILE, SPEC_LINT_REFUSED_KIND, recordFailure } from "../failure-ledger.ts";
import { answerLabelRefusal } from "../answer-label-guard.ts";
import { attempt } from "../lib/attempt.ts";
import { testsFirstOf } from "../merge-guard.ts";
import { githubTicketAdapter, TRACKER as TICKET_TRACKER } from "../ticket-port/github-adapter.ts";
import { SPEC_REVIEW_LABEL, lintRowBody, specLintRefusalReason } from "../spec-lint.ts";
import { SPEC_REVIEW_WAKE, type LintDeps } from "../spec-lint-promotion.ts";
import { CLAIM_LABEL, READY_LABEL } from "../claim-labels.ts";
import {
  BACKLOG_LABEL, OUT_OF_RELEASE_LABEL as OUT_OF_RELEASE, ANSWER_PREFIX,
} from "../project-vocabulary.ts";
import {
  READY_STATUS, fetchIssueBoardStatus, homeTracker, milestoneRefusal, openMilestones,
  parentFromArgv, roadmapFromArgv, sameTracker, type RoadmapField,
} from "./title-kind-and-label-refusals.ts";
import {
  ROADMAP_FLAG, absentRegionTopDirReason, defaultRun, fileRefusalReason, sessionFromArgv,
  type Tracker,
} from "./issue-body-and-region-checks.ts";
import {
  ensureLabelsOn, failedLabelWrite, labelSetForPromotion, openUnclaimedGate, promoteFromArgv,
  promotionLabelsSettled, readSpecLintFlag, specLintDeps, unverifiedPromotionFields,
  usesMilestones,
} from "./roadmap-and-milestone-checks-m1.ts";
import type { SpecLintAtPromotion, SpecReviewDeps } from "./roadmap-and-milestone-checks-m1.ts";

/**
 * `gh issue create` is told the tracker's repository unless the filing is in the home tracker, where it runs as it always did. Ours is
 * appended last, and `gh` takes the last `--repo`, so a filer's own `--repo` cannot send the row somewhere its labels and board are not.
 * @param argv @param {Tracker} tracker @param {{ tracker: Tracker[] }} declaration @returns {string[]}
 */
export const filedInTracker = (argv: string[], tracker: Tracker, declaration: { tracker: Tracker[]; }): string[] => (usesMilestones(tracker, declaration) ? argv : [...argv, "--repo", tracker.repo]);

/** `--roadmap=` with no `--parent=` is refused: the value comes from the epic. Pure, so it is asked before anything is read. @param {string[]} argv @returns {string | null} */
export function roadmapWithoutParentRefusal(argv: string[]): string | null {
  if (roadmapFromArgv(argv) === null || parentFromArgv(argv) !== null) return null;
  return `row-file: REFUSING to file -- \`${ROADMAP_FLAG}\` is given with no \`--parent=\`. The Roadmap value comes from the epic a row is filed under, so a row with no `
    + "epic has nothing to take it from. Pass `--parent=<epic>`, or drop the flag. Nothing was filed.";
}

/**
 * The refusal for a filing that declares no release: the milestone one, naming the home tracker's milestones, or for any other tracker
 * the label-only one, which reads nothing.
 * @param tracker @param {{ tracker: Tracker[] }} declaration @param {{ run: typeof defaultRun, milestones: typeof openMilestones }} deps @returns {string}
 */
export function undeclaredReleaseRefusal(tracker: Tracker, declaration: { tracker: Tracker[]; }, { run, milestones }: { run: typeof defaultRun; milestones: typeof openMilestones; }): string {
  if (usesMilestones(tracker, declaration)) return milestoneRefusal(milestones({ run, repo: tracker.repo }), tracker.repo);
  return `row-file: REFUSING to file a row that declares no release -- nothing was sent to GitHub.\n`
    + `  ${tracker.repo} has no release milestone: an org row says it is outside the release with \`--label ${OUT_OF_RELEASE}\`.`;
}

export function optionNamed(field: RoadmapField, given: string) {
  return field.options.find((o) => o.name === given.trim())
    ?? field.options.find((o) => o.name.toLowerCase() === given.trim().toLowerCase());
}

/**
 * #4601: HOW MUCH OF THE TREE THIS REGION RESERVES, judged by `blast-radius.ts`. Over 20 files or 5 open rows and pull requests refuses
 * unless the body declares a sweep; the reads go through the injected `run`, so a test needs no network.
 */
export function blastRadiusOf(body: string, run: typeof defaultRun, declaration: Parameters<typeof ghBlastReads>[1]): BlastVerdict {
  return blastRadiusGate(body, ghBlastReads(run, declaration));
}

function setStatusOnBoardOf({ repo, board }: Tracker, { issueNumber, statusName, run }: Parameters<typeof moveOnBoardOf>[1]): void {
  const code = rows();
  code.setProjectStatus({ owner: board.owner, projectNumber: board.number, url: `https://github.com/${repo}/issues/${issueNumber}`, status: statusName, run: code.argumentsRunOf(run) });
}

function unmovedStatus({ board }: Tracker, { issueNumber, statusName }: Parameters<typeof moveOnBoardOf>[1], message: string): ReturnType<typeof moveProjectStatus> {
  return { moved: false, notOnBoard: /is not an item in project/.test(message),
    reason: `could not move #${issueNumber}'s Status to "${statusName}" on ${board.owner}/projects/${board.number} -- ${message}` };
}

/** #2111: the one flag that makes this invocation a PROMOTE rather than a FILE. */
export const PROMOTE_FLAG = "--promote=";

const SOURCE_FILE = /\.(?:[cm]?[jt]sx?|py|go|rs|sh)$/i;

const TEST_FILE_NAME = /(?:\.(?:test|spec)\.[a-z]+$|(?:^|\/)test_[^/]+$|_test\.[a-z]+$)/i;

/** A row that says it carries a spec: the fence's opening (a block never closed included, so it is refused as missing and not read as none), a `Spec` heading, or `Spec:`. */
const SPEC_MARKER = /^[ \t]*(?:```spec\b|#{1,6}[ \t]*spec\b|(?:\*\*|__)?spec:)/im;

export function hostDecisionDeps(): DecisionDeps {
  const host = homeHostConfig();
  const projectDir = primarySettingsOf(host) ?? process.cwd(); // `.agent-org/decisions.json` is the primary project's settings
  return { host, switchesPath: decisionSwitchesPath(projectDir), logPath: decisionLogPathFrom(stateEntryPath("wake-ledger")) };
}

/**
 * The warning's two writes: the comment that ASKS (first, because `answerLabelRefusal` wants the newest comment to ask the session something), then ONE label
 * write carrying `spec:review` and `answer:product-manager`. A row that already carries `spec:review` was warned about once, and a second `--promote` of it
 * (the act is idempotent) does not comment or wake again. The comment goes through the ticket port, so this file gains no `gh` call.
 */
export function raiseSpecReview(issueNumber: number, verdict: { reason: string; score: number; }, deps: Required<Pick<SpecReviewDeps, "run" | "fetchLabels" | "ensureLabels">>): boolean {
  const { run, fetchLabels, ensureLabels } = deps;
  const have = fetchLabels(issueNumber).labels;
  if (have.includes(SPEC_REVIEW_LABEL)) return false;
  const wakeLabel = `${ANSWER_PREFIX}${SPEC_REVIEW_WAKE}`;
  const text = `Jev read #${issueNumber}'s spec at promotion and scored it ${verdict.score} of 5. ${verdict.reason}\n\n`
    + `${SPEC_REVIEW_WAKE}: should the spec be tightened before a worker claims it? The row stays Ready; this is a warning, not a refusal (agent-org#1017).`;
  const refused = answerLabelRefusal({ state: "OPEN", lastComment: { body: text }, session: SPEC_REVIEW_WAKE });
  githubTicketAdapter({ run: rows().argumentsRunOf(run), scope: REPO })
    .postDecision({ tracker: TICKET_TRACKER, scope: REPO, id: issueNumber }, { role: "jev", runId: `spec-review-${issueNumber}`, kind: "spec-review", text });
  const wanted = [SPEC_REVIEW_LABEL, ...(refused === null ? [wakeLabel] : [])];
  ensureLabels(wanted);
  writeLabelSet(run, issueNumber, [...have, ...wanted.filter((label) => !have.includes(label))]);
  return true;
}

/**
 * #2111: the CLI's promote path. Exit 1 means REFUSED and nothing was changed; exit 2 means something was
 * written and could not be confirmed -- `createIssue`'s own two codes, meaning the same two things.
 * @param argv the list of string
 * @param [deps]
 * @param deps.run the run
 * @param deps.fetchBoardStatus the fetchBoardStatus
 * @param deps.fetchLabels the fetchLabels
 * @param deps.moveStatus the moveStatus
 * @param deps.ensureLabels the ensureLabels
 * @param deps.specLint the SpecLintAtPromotion
 * @returns the process exit code
 */
export function promoteRow(argv: string[], deps: {
    run?: typeof defaultRun; fetchBoardStatus?: typeof fetchIssueBoardStatus;
    fetchLabels?: typeof fetchIssueLabels; moveStatus?: typeof moveTrackerStatus;
    ensureLabels?: typeof ensureLabelsOn; specLint?: SpecLintAtPromotion;
} = {}): number {
  const merged = { run: defaultRun, fetchBoardStatus: fetchIssueBoardStatus, fetchLabels: fetchIssueLabels,
    moveStatus: moveTrackerStatus, ensureLabels: ensureLabelsOn, ...deps };
  const stray = promoteArgvRefusal(argv);
  if (stray) {
    process.stderr.write(`${stray}\n`);
    return 1;
  }
  const issueNumber = promoteFromArgv(argv);
  if (issueNumber === null) {
    process.stderr.write(`row-file: \`${PROMOTE_FLAG}<n>\` needs a row number -- \`${PROMOTE_FLAG}2111\`. `
      + "Nothing was changed.\n");
    return 1;
  }
  const result = promoteAndVerify(issueNumber, sessionFromArgv(argv), merged);
  if (!result.ok) {
    process.stderr.write(`${result.message}\n`);
    return result.code;
  }
  process.stdout.write(`${result.message}\n`);
  return 0;
}

/**
 * #2111: EVERY OTHER ARGUMENT, REFUSED -- a promotion files nothing, so a `--title`, `--body`, `--label`
 * or `--milestone` beside it is a caller who thinks they are filing. `refuseUnknownFlags` cannot catch
 * these: they are flags this command genuinely knows, on the other of its two paths, and a flag silently
 * ignored on the path you are actually on is the exact defect that file exists to end.
 *
 * `--session=<name>` is the one exception, ACCEPTED AND ECHOED in the success line rather than ignored:
 * every other act in this org names its session, and a refusal there would put friction on the act whose
 * whole purpose is to be used instead of three hand writes.
 * @returns
 */
export function promoteArgvRefusal(argv: string[]): string | null {
  const stray = argv.filter((a) => !a.startsWith(PROMOTE_FLAG) && !a.startsWith("--session="));
  if (stray.length === 0) return null;
  return `row-file: REFUSING to promote -- \`${PROMOTE_FLAG}<n>\` takes no argument but \`--session=<name>\`, `
    + `and ${stray.length} other(s) were given: ${stray.join(", ")}. A promotion FILES NOTHING: it adds `
    + `\`${READY_LABEL}\`, removes \`${BACKLOG_LABEL}\` and moves the Status of a row that already exists. `
    + "Nothing was changed.";
}

/**
 * #2111: promote #`issueNumber` to Ready as ONE act -- add `ready`, remove `backlog`, move the Status,
 * and report nothing until a fresh read-back confirms all three.
 *
 * Every dependency is injectable for the same reason `createIssue`'s are: a test proves the order, the
 * single label edit, each refusal and the read-back without spawning a real `gh` or reaching GitHub.
 * Module-local, unlike `boardAndVerify`: `promoteRow` is the only caller and the only seam the tests
 * need, so exporting this as well would be a second front door onto one act.
 * @param issueNumber the row's issue number
 * @param session the session named by `--session=`, echoed in the success line when there is one
 * @param deps the reads and writes this act injects
 * @param deps.run the `gh` call, the real one unless a test hands it another
 * @param deps.fetchBoardStatus the reader of the row's board Status
 * @param deps.fetchLabels the reader of the row's labels
 * @param deps.moveStatus the Status move, as `moveTrackerStatus` says it
 * @param deps.ensureLabels the label ensurement on the tracker
 * @param [deps.specLint] the spec lint's settings at promotion, when the caller has one
 * @returns
 */
function promoteAndVerify(issueNumber: number, session: string | null, deps: {
        run: typeof defaultRun; fetchBoardStatus: typeof fetchIssueBoardStatus;
        fetchLabels: typeof fetchIssueLabels; moveStatus: typeof moveTrackerStatus;
        ensureLabels: typeof ensureLabelsOn; specLint?: SpecLintAtPromotion;
    }): { ok: true; message: string; } | { ok: false; code: number; message: string; } {
  const gate = promoteGate(issueNumber, deps);
  if (gate.refusal !== null) return { ok: false, code: 1, message: gate.refusal };
  return writePromotion(issueNumber, session, deps);
}

/**
 * #2111: the Status FIRST, then the one label write, then the read-back.
 *
 * THAT ORDER IS LOAD-BEARING, and for a different reason than filing's. `boardAndVerify` labels last so
 * no reader ever sees `ready` on a row with no Status (#867's floor). Here the row already HAS a Status,
 * so the argument is the other one: the label write sits behind the Status move, so a Status failure
 * writes nothing at all and leaves the row exactly as it was.
 *
 * The reviewer's should-fix on `3de784b0` is what the rest of this comment answers: ordering alone is not
 * a guarantee, and the second failure has to be survivable too. It is, in three named ways -- the label
 * write is ONE set replacement, so it cannot half-apply (`labelSetForPromotion`); its failure is reported
 * at exit 2 naming the exact state rather than being silent; and the REPAIR is this same act, which is
 * idempotent, so recovery is running it again rather than a hand-written rollback that would itself be a
 * second non-atomic write. `row-file.test.ts` drives that recovery: a failed write followed by a second
 * run that lands.
 * @param issueNumber the row's issue number
 * @param session the session named by `--session=`, echoed in the success line when there is one
 * @param deps the reads and writes this act injects
 * @param deps.run the `gh` call, the real one unless a test hands it another
 * @param deps.fetchBoardStatus the reader of the row's board Status
 * @param deps.fetchLabels the reader of the row's labels
 * @param deps.moveStatus the Status move, as `moveTrackerStatus` says it
 * @param deps.ensureLabels the label ensurement on the tracker
 * @returns
 */
function writePromotion(issueNumber: number, session: string | null, deps: {
        run: typeof defaultRun; fetchBoardStatus: typeof fetchIssueBoardStatus;
        fetchLabels: typeof fetchIssueLabels; moveStatus: typeof moveTrackerStatus;
        ensureLabels: typeof ensureLabelsOn;
    }): { ok: true; message: string; } | { ok: false; code: number; message: string; } {
  const { run, moveStatus } = deps;
  const statusResult = moveStatus(issueNumber, READY_STATUS, { run });
  if (!statusResult.moved) {
    return { ok: false, code: 1, message: `row-file: REFUSING to promote -- #${issueNumber}'s Status could `
      + `not be moved to "${READY_STATUS}": ${statusResult.reason}\n  NOTHING was relabelled: the label `
      + "write sits behind the Status move and never ran, so the row is exactly as it was. Fix the board "
      + "and run this again -- there is no half-promotion to clean up first." };
  }
  const failed = writePromotionLabels(issueNumber, deps);
  if (failed) return failed;
  return verifyPromotion(issueNumber, session, deps);
}

/**
 * #4078: THE STATUS MOVE, ON THE TRACKER'S BOARD. The home tracker's is `moveProjectStatus` exactly as it was, with its pre-write snapshot of
 * the home board (#399, #747's floor). Another tracker's board is not that board, and the snapshot reads the home one, so a move on it is the
 * one `item-edit` and its failure, stated rather than guarded by a reading of the wrong board.
 * @param issueNumber the row's issue number
 * @param statusName the status the row moves to
 * @param [deps] the run and the tracker to move on, the home's by default
 * @param [deps.run] the `gh` call, the real one unless a test hands it another
 * @param [deps.tracker] the tracker whose board the move happens on, the home's by default
 * @returns
 */
export function moveTrackerStatus(issueNumber: number, statusName: string, { run = defaultRun, tracker = homeTracker() }: { run?: typeof defaultRun; tracker?: Tracker; } = {}): ReturnType<typeof moveProjectStatus> {
  if (sameTracker(tracker, homeTracker())) return moveProjectStatus(issueNumber, statusName);
  return moveOnBoardOf(tracker, { issueNumber, statusName, run });
}

function moveOnBoardOf(tracker: Tracker, move: { issueNumber: number; statusName: string; run: typeof defaultRun }): ReturnType<typeof moveProjectStatus> {
  try {
    setStatusOnBoardOf(tracker, move);
    return { moved: true };
  } catch (error) {
    return unmovedStatus(tracker, move, (error as Error).message);
  }
}

/**
 * #2111: the read-back, and the only place a promotion is allowed to report success.
 *
 * `boardAndVerify`'s pattern, inherited for the reason it was built: a promotion that reports success
 * without confirming the board is the drift it exists to close.
 * @param issueNumber the row's issue number
 * @param session the session named by `--session=`, echoed in the success line when there is one
 * @param deps the reads this read-back injects
 * @param deps.run the `gh` call, the real one unless a test hands it another
 * @param deps.fetchBoardStatus the reader of the row's board Status
 * @param deps.fetchLabels the reader of the row's labels
 * @returns
 */
function verifyPromotion(issueNumber: number, session: string | null, { run, fetchBoardStatus, fetchLabels }: {
        run: typeof defaultRun; fetchBoardStatus: typeof fetchIssueBoardStatus;
        fetchLabels: typeof fetchIssueLabels;
    }): { ok: true; message: string; } | { ok: false; code: number; message: string; } {
  const after = attempt(() => ({ labels: fetchLabels(issueNumber).labels,
    boardStatus: fetchBoardStatus(issueNumber, { run }) }));
  if (!after.ok) {
    return { ok: false, code: 2, message: `row-file: #${issueNumber}'s promotion was WRITTEN but could not `
      + `be read back, so it is unconfirmed rather than done. ${(after.error as Error).message}` };
  }
  return promotionVerdict(issueNumber, session, after.value);
}

function promotionVerdict(issueNumber: number, session: string | null, after: Parameters<typeof unverifiedPromotionFields>[0]): ReturnType<typeof verifyPromotion> {
  const missing = unverifiedPromotionFields(after);
  if (missing.length > 0) {
    return { ok: false, code: 2, message: `row-file: #${issueNumber} was written, but the read-back does not `
      + `confirm it -- missing: ${missing.join("; ")}. Refusing to report a promotion it could not confirm.` };
  }
  const by = session ? ` by ${session}` : "";
  return { ok: true, message: `PROMOTED #${issueNumber}${by} -- \`${READY_LABEL}\` on, \`${BACKLOG_LABEL}\` `
    + `off, Project ${PROJECT_NUMBER} Status "${READY_STATUS}"; all three confirmed by a fresh read.` };
}

/**
 * #2111: the label half -- read, decide, write ONCE. `null` when there is nothing left to report, which
 * is both "written" and "there was nothing to write".
 * @returns
 */
function writePromotionLabels(issueNumber: number, deps: {
        run: typeof defaultRun; fetchLabels: typeof fetchIssueLabels;
        ensureLabels: typeof ensureLabelsOn;
    }): { ok: false; code: number; message: string; } | null {
  const fresh = freshLabelsForWrite(issueNumber, deps);
  if (fresh.refusal !== null) return { ok: false, code: 2, message: fresh.refusal };
  if (promotionLabelsSettled(fresh.labels)) return null;
  const wanted = labelSetForPromotion(fresh.labels);
  const written = attempt(() => setPromotedLabels(issueNumber, wanted, deps));
  return written.ok ? null : { ok: false, code: 2, message: failedLabelWrite(issueNumber, written.error) };
}

function setPromotedLabels(issueNumber: number, wanted: string[], { run, ensureLabels }: Parameters<typeof writePromotionLabels>[1]): void {
  // #749's lesson, the same one `boardAndVerify` pays: a label the repository does not have is a
  // refusal, and `--force` makes the creation idempotent. Kept ahead of the set write because it is
  // unknown whether this endpoint mints a missing name, and that is not a question to answer live.
  ensureLabels([READY_LABEL], { run });
  writeLabelSet(run, issueNumber, wanted);
}

/** THE ONE WRITE of a row's whole label list in this file: one request that SETS it (`setRowLabels`). The promotion and the spec review's warning both go through it. */
function writeLabelSet(run: typeof defaultRun, issueNumber: number, labels: string[]): void {
  const code = rows();
  code.setRowLabels({ repo: REPO, number: issueNumber, labels, run: code.argumentsRunOf(run) });
}

/**
 * #2111: the labels READ AGAIN, immediately before the set write, and the claim question asked a SECOND
 * time.
 *
 * A set write carries every label the row holds, so it must be computed from the newest read there is --
 * never from `promoteGate`'s, which by then is a Project round trip (the Status move) older. The second
 * claim check is not defensive habit either: a claim landing in that window, written over by a set
 * computed from the older read, would ERASE `in-progress`, `session:*`, `branch:*` and `worktree:*` --
 * destroying a claim in order to add a label. The gate's own refusal says why promoting a claimed row is
 * wrong; this one exists because writing over one is worse than promoting it.
 *
 * Both refusals here carry code 2, not 1: the Status is already `Ready` by the time this is asked, so
 * something HAS been written and "nothing was changed" would be false.
 * @returns
 */
function freshLabelsForWrite(issueNumber: number, { fetchLabels }: { fetchLabels: typeof fetchIssueLabels; }): { refusal: string; } | { refusal: null; labels: string[]; } {
  const read = attempt(() => fetchLabels(issueNumber).labels);
  if (!read.ok) return { refusal: unreadLabelsRefusal(issueNumber, read.error) };
  const labels = read.value;
  if (labels.includes(CLAIM_LABEL)) {
    return { refusal: `row-file: #${issueNumber}'s Status is now "${READY_STATUS}" but the row was CLAIMED `
      + `between the gate's read and this write (\`${CLAIM_LABEL}\` is on it now). REFUSING the label `
      + `write: it sets the whole list, so it would erase the claim's own labels to add \`${READY_LABEL}\`. `
      + `Nothing was relabelled. A claimed row is In progress, not Ready -- move its Status back if that `
      + "is not what the board should say." };
  }
  return { refusal: null, labels };
}

function unreadLabelsRefusal(issueNumber: number, error: unknown): string {
  return `row-file: #${issueNumber}'s Status is now "${READY_STATUS}" but its labels could not `
    + `be read, so the label write DID NOT RUN -- a set write computed from a stale read would carry `
    + `whatever the row held a moment ago and erase anything else. ${(error as Error).message}`
    + `\n  The labels are untouched. Run \`--promote=${issueNumber}\` again: it is idempotent.`;
}

/**
 * #2111: everything that must be true BEFORE anything is written -- the row exists, is open, is not
 * already claimed, and its body is still claimable. Every refusal here leaves the row untouched.
 * @param issueNumber the number
 * @param deps
 * The labels it reads are NOT handed on: `writePromotionLabels` reads them again immediately before the
 * write, because a set write computed from a read this old could erase a label added since (#2111 rework).
 * @param deps.run the run
 * @param deps.fetchLabels the fetchLabels
 * @param deps.specLint the SpecLintAtPromotion
 * @returns
 */
function promoteGate(issueNumber: number, deps: { run: typeof defaultRun; fetchLabels: typeof fetchIssueLabels; specLint?: SpecLintAtPromotion; }): { refusal: string | null; } {
  const state = openUnclaimedGate(issueNumber, deps);
  return state.refusal === null ? { refusal: claimableBodyRefusal(issueNumber, deps.run, deps.specLint) } : { refusal: state.refusal };
}

/** #4456: the other half of `promoteGate` -- is the row's body one a session could claim? `null` is yes. */
export function claimableBodyRefusal(issueNumber: number, run: typeof defaultRun, specLint: SpecLintAtPromotion = {}): string | null {
  const body = attempt(() => rowBodyOf(issueNumber, run));
  if (!body.ok) {
    return `row-file: REFUSING to promote -- #${issueNumber}'s body could not be read, so the `
      + `claimability check below could not be asked. ${(body.error as Error).message}`;
  }
  // agent-org#1017: a promotion records what the spec lint refused; a bare `promoteRefusalReason` call records nothing.
  return promoteRefusalReason(body.value, issueNumber, {}, { record: recordSpecLintRefusals, ...specLint });
}

/** A row's body, as the code host prints it. THE ONE READ of it in this file's promotion path: the claimability check and Jev's reading of the spec both go through it. */
export function rowBodyOf(issueNumber: number, run: typeof defaultRun): string {
  const code = rows();
  return code.bodyTextOfRowIn({ repo: REPO, number: issueNumber, run: code.argumentsRunOf(run) });
}

/** One ledger line per finding (row, field, rule). Never throws: `recordFailure` says an append it could not make on stderr, and the refusal is what it was. */
export function recordSpecLintRefusals(issueNumber: number, findings: readonly { field: string; rule: string; }[],
  { logPath = stateEntryPath(FAILURE_LEDGER_FILE), now = Date.now() }: { logPath?: string; now?: number; } = {}): void {
  for (const { field, rule } of findings) recordFailure({ logPath, classKey: SPEC_LINT_REFUSED_KIND, ref: `#${issueNumber} ${field} ${rule}`, now });
}

/**
 * #2111 clause 2: IS THE ROW STILL CLAIMABLE AS IT STANDS? Asked of the row's EXISTING body, through the
 * two rules that already own this question -- `templateFieldsReason` (the claim side's own refusal,
 * which names the issue number) and `fileRefusalReason` (the filing side's, this file's own) -- never a
 * third copy that could drift from either.
 *
 * NOT HYPOTHETICAL, and that is why this clause is in the row. #2050 needed an `## Open-check` written
 * and a duplicated `## Acceptance` heading demoted AT PROMOTION TIME: a promote act that skipped these
 * would have published an unclaimable Ready row, which is a worse state than the unpromoted one it came
 * from -- the gate offers it, a session claims it, and `row-claim` refuses after the round trip.
 *
 * `fileRefusalReason`'s own wording says "REFUSING to file". Kept verbatim rather than reworded, because
 * the alternative is a second set of strings saying the same thing, and the trailing line below says
 * plainly which body was asked and when.
 * @param body @param {number} issueNumber
 * @returns
 */
export function promoteRefusalReason(body: string | null, issueNumber: number,
  absentDeps: Parameters<typeof absentRegionTopDirReason>[1] = {}, specLint: SpecLintAtPromotion = {}): string | null {
  const fields = templateFieldsReason(body ?? "", issueNumber);
  if (fields) return `row-file: REFUSING to promote -- ${fields}`;
  const filing = fileRefusalReason(body);
  if (!filing) return fileableBodyRefusal(body ?? "", issueNumber, { absentDeps, specLint });
  return `${filing}\n  Asked of #${issueNumber}'s EXISTING body at promotion time, in the filing rule's own `
    + "wording: a body that could not be FILED as it stands must not be made Ready either, because Ready "
    + "is where a claimant meets it. Nothing was changed.";
}

function fileableBodyRefusal(body: string, issueNumber: number,
  { absentDeps, specLint }: { absentDeps: Parameters<typeof absentRegionTopDirReason>[1]; specLint: SpecLintAtPromotion }): string | null {
  // #877: the `--ready` filing refusal for a Region directory the repository lacks (#855), which a backlog row promoted here never met.
  const absent = absentRegionTopDirReason(body, { ...absentDeps, act: "promote" });
  if (absent !== null) return `row-file: ${absent}\n  Asked of #${issueNumber}'s EXISTING body at promotion time. Nothing was changed.`;
  return specLintPromotionReason(body, issueNumber, specLint); // agent-org#1017: last, so a row that fails the cheap rules above is not also linted
}

/** THE LINT'S VERDICT AT PROMOTION, `null` meaning proceed. Off, it is `null` without reading anything. */
function specLintPromotionReason(body: string, issueNumber: number, { enabled = readSpecLintFlag(), deps, record }: SpecLintAtPromotion): string | null {
  if (!enabled) return null;
  const lintDeps = deps ?? specLintDeps();
  const reason = specLintRefusalReason(body, issueNumber, lintDeps, { requireBlock: requiresSpecBlock(body) });
  if (reason !== null) record?.(issueNumber, refusedFindings(body, lintDeps));
  return reason;
}

/**
 * IS THIS A BUILD ROW, which is the CALLER's question (`specLintRefusalReason` takes it as `requireBlock`)? A Region that names a source file, and a body that says
 * `Tests-first:` or carries a spec marker. A decomposition, investigation or fleet row names no source file or no marker, and is exempt by saying nothing (a11ign#5109).
 */
function requiresSpecBlock(body: string): boolean {
  const names = regionPathTokens(body).map((token) => splitRegionEntry(token).path);
  const buildsSource = names.some((path) => SOURCE_FILE.test(path) && !TEST_FILE_NAME.test(path));
  return buildsSource && (testsFirstOf(body).marked || SPEC_MARKER.test(body));
}

/** The (field, rule) of each finding of a body the lint refused. A row refused for having no block has no finding of the lint's, and is `spec` / `no-block`. */
function refusedFindings(body: string, deps: LintDeps): { field: string; rule: string; }[] {
  const linted = lintRowBody(body, deps);
  return linted.status === "linted" ? linted.findings.map(({ field, rule }) => ({ field, rule })) : [{ field: "spec", rule: "no-block" }];
}
