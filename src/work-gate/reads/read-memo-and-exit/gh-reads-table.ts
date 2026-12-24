/** The table of the gate's `gh` and `git` reads, kept beside the code so a new read is counted on purpose. */
/**
 * WHAT A TICK ACTUALLY COSTS, COUNTED RATHER THAN REMEMBERED.
 *
 * "Two `gh` calls, no model" is this org's shorthand for the gate -- it is in `agent-practices.md`, it was
 * in two comments in this file, and IT WAS WRONG. `main` has made four unconditional reads since long
 * before the recent causes: the pull-request list, the Ready rows, the promotable backlog and the
 * chairman-blocked rows. The number was true when the file was written and nobody re-counted it while
 * three readers were added.
 *
 * FOUND BY A REVIEWER, ON A CHANGE THAT REPEATED IT. #1769's own comment claimed "the two-call steady
 * state is unchanged"; `reviewer` measured the call sites and reported it as a should-fix. The claim that
 * mattered -- that the new read is CONDITIONAL and a healthy tick does not pay it -- was true. The number
 * it was attached to was inherited, and this constant exists so the next person inherits a count that is
 * checked instead.
 *
 * The conditional reads are deliberately NOT in this number: `requiredCheckNames` is paid only by a tick
 * that saw a settled-red check.
 *
 * THERE IS NO LONGER A SILENCE-CONDITIONAL READ, and its removal is #1938. `readOpenRowState` used to
 * ask for `number,body,blockedBy` over the same 500 open rows the UNCONDITIONAL `readOpenRows` had
 * already fetched in the same process, one tick earlier -- a strict subset of a list the gate held in
 * hand. `openRowState` now derives the same answer from those rows without asking again. The key that
 * named it is gone rather than emptied, so nothing reads a stale name.
 *
 * THERE IS NO LONGER AN EMPTY-SHELF-CONDITIONAL READ EITHER, and its removal is #4042. `readEpics` (`issue list
 * --label epic`) was paid only by a tick that found no Ready row, so a finished epic reached nobody while a
 * single row was Ready (#2899 sat at 13 of 13 for three days). `readOpenRows` now carries `subIssuesSummary`
 * and `epicRowsOf` filters the epics out of it: the unconditional count is UNCHANGED at the number the test
 * pins, and the conditional read is gone, so a tick makes one `gh` call fewer on an empty shelf and none more
 * on a busy one.
 *
 * THE THREE LABEL LISTS BELOW ARE A CEILING, NOT A COUNT (#4899). `readWithFirstWaveTogether` makes `issue list --label ready|backlog|needs:chairman`
 * from the one 500-row open list when that list came back COMPLETE (under 500 rows) and names the fields the label read asked for, so a healthy tick sends
 * ONE `issue list` per tracker where it sent three or four. A full page falls back to the per-label reads, which is why they stay in this list and the
 * number the test pins stays where it was: the ceiling is what a tick with 500 or more open rows pays. `src/work-gate.test.ts` counts the calls of a
 * fixed fixture, in both shapes.
 * The claimed rows' comments are not in the unconditional read, because that would carry every comment on every open row through a 32 MB buffer on every tick.
 * A quiet org pays nothing for the claimed-row read, and a busy one always meets its condition, so the read counts as conditional rather than unconditional.
 */
export const GH_READS = Object.freeze({
  unconditional: ["pr list --state open --limit 20 (readPrs)",
    "api graphql repository.issues(labels: ready, states: OPEN) (readReadyRows)", "api graphql repository.issues(labels: backlog, states: OPEN) (readPromotableRows)",
    "api graphql repository.issues(labels: needs:chairman, states: OPEN) (readChairmanBlocked)", "issue list (all open: answer/blocked labels)",
    "label list --search answer: (readClosedAnswerRows)",
    "api graphql repository { a<n>: issues(labels: [<answer label>], states: CLOSED) } (readClosedAnswerRows -- answer-owed on a closed row; one alias per label, since a search's OR is a connection's AND)",
    "api graphql repository { a<n>: pullRequests(labels: [<answer label>], states: [CLOSED, MERGED]) } (readClosedAnswerRows -- answer-owed on a merged or closed pull request)",
    "api actions/workflows/trunk.yml/runs (readTrunkRed -- trunk-red)",
    "api graphql repository.issues(states: OPEN) { projectItems } (readRowsOffBoard -- row-off-board)",
    "api repos/{repo}/pulls?state=closed&sort=updated (readLastMergedAt -- org-health's no-merge-while-work-exists)",
    "api repos/{repo}/actions/workflows/release.yml/runs (readReleaseRuns -- org-health's release-run-failed)",
    "api repos/{repo}/issues?state=closed (readClassRepeat -- org-health's class-repeat)",
    "api repos/{repo}/issues?state=open&labels=incident (readFleetBuildIncidents -- org-health's fleet-build-mixed-over-4h)"],
  conditionalOnCompleteHerdrListing: "api graphql repository.issues(labels: in-progress, states: CLOSED) number,labels,closedAt, the newest 500 (readClosedClaimLabelRows, once per declared tracker -- a closed row's claim labels, stripped when the holder is not listed, or is an idle worker past ten minutes)",
  conditionalOnListedWorker: "api repos/<repo>/issues/<n> for each listed worker-<n>, and each worker-<key>-<n> in its own tracker, then issues/<n>/comments, issues/<n>/timeline and pulls/<n> for each CLOSED claimed row (readClosedClaimedRows -- a closed row's claim, over REST: GraphQL's pool can run dry, REST's does not, agent-org#1113)",
  conditionalOnChairmanLabelledRow: "api repos/{owner}/{repo}/issues/{n}/events and /comments (withChairmanEventTimes -- chairman-answered)",
  perOtherCodeRepositoryOpenList: "pr list --state open --limit 20 (readPrs via readLanes -- per non-primary code repository)",
  perOtherCodeRepositoryMergedList: "pr list --state merged --limit 100 (readMergedPrs via readElsewherePrs -- per non-primary code repository, while a row is claimed)",
  conditionalOnFullOpenPage: "pr list --state open --limit 100 (readPrs -- only for a repository whose first page of OPEN_PRS_FIRST_PAGE came back full)",
  perOtherCodeRepository: "api repos/{repo}/actions/workflows/ci.yml/runs, once for event=push and once for event=schedule, and actions/runs/{id}/jobs of the newest verdict run (readTrunkRed -- trunk-red for a declared code repository)",
  conditionalOnRed: "api rules/branches/main, then branches/main only if that gave no list (requiredCheckNames)",
  conditionalOnRedBase: "api commits/main (readBaseTip -- pr-checks-failing's `has main moved`)",
  conditionalOnUnreviewedGreenPr: "api repos/{repo}/compare/{base}...{head} (withPatchIds -- the patch id), and pulls/{n}/commits while checks run",
  conditionalOnEqualPatchRefusal: "api repos/{repo}/commits/{sha}/check-runs (withFailingChecks -- does the refusal still apply)",
  conditionalOnAwaitingEvidenceLabel: "api repos/{repo}/issues/{n}/events (readEvidenceLabelledAt -- awaiting-evidence-stale)",
  conditionalOnCallCountedRow: "api repos/{repo}/issues/{n}/events (readWaitClearedAt -- row-call-count-signal)",
  conditionalOnRecentlyTouchedClaimedRow: "api repos/{repo}/issues/{n}/timeline (readRowTimeline -- answer-given)",
  conditionalOnGreenUnheldPr: "api graphql (open PRs' mergeQueueEntry -- readUnarmed)",
  conditionalOnUnarmedPr: "api graphql timelineItems (readEjections); api actions/runs?event=merge_group; run view --log-failed (readEjectionRun)",
  conditionalOnClaimedRows: "issue list --label in-progress --json number,comments"
    + " (readClaimedRowComments -- claimed-row-amended); plus, only when a row comes back at the 100-comment cap, ONE batched"
    + " api graphql for those rows' last 100 comments (#3821)",
  conditionalOnClaimedBranches: "pr list --state merged --limit 100 --json number,headRefName,mergedAt,title,labels"
    + " (readMergedPrs -- claim-stalled's merged release)",
  conditionalOnBranchedReadyRows: "pr list --head <branch> --state all --limit 100 --json number,state (readBranchPrs -- a closed-unmerged branch is a replacement, not unshipped work; a full page is refused)",
  conditionalOnClearedRows: "issue list --state closed --limit 100 --search sort:updated-desc --json number,closedAt,updatedAt"
    + " (readRecentlyClosed -- unclaimed-blocker-cleared's and blocker-cleared's backoff)",
  conditionalOnRedTrunk: "api runs/{id}/jobs, check-runs/{id}/annotations, run view --log-failed,"
    + " commits/{sha}/pulls (readTrunkRed -- trunk-red)",
  conditionalOnCitedRepeatingLine: "api graphql repository.issue(number) (settleCitedRepeatingLines -- repeating-log-line, through the ticket port)",
  conditionalOnOverdueList: "issue comment (settleOverdueLists -- org-health's overdue list, through the ticket port)",
  conditionalOnOffBoardRows: "api graphql issue(number), project item-add, project item-edit, issue comment (settleOffBoardRows -- row-off-board, through the ticket port)",
  conditionalOnUnarmedArm: "pr view, api graphql (blockers, ejection, armed read-back), pr merge --auto, issue comment (settleUnarmedPrs -- pr-green-unarmed, through the code-host port)",
});

/**
 * THE READS THAT SPEND NO API POOL AT ALL, counted separately BECAUSE they are free rather than left out
 * because they are.
 *
 * `GH_READS` above exists because "two `gh` calls" was repeated for weeks while three readers were added,
 * and a reviewer had to measure the call sites to find it. A read that costs no pool is even easier to
 * add uncounted, and this one is load-bearing in a way that makes its cost worth writing down: #2031's
 * detection MUST NOT spend GraphQL, because the board goes stale precisely when the pool is exhausted
 * and a detector that spent it would be blind in the same outage that produces the defect. That is a
 * property of the implementation, so it is stated where the next person adding a read will read it, and
 * pinned behaviourally in `work-gate.test.ts` (the seam is handed a spy and the binary it spawns is
 * asserted to be `git`, never `gh`).
 */
export const GIT_READS = Object.freeze({
  unconditional: ["git ls-remote --heads origin (readRowBranches -- row-branch-unshipped)"],
  conditionalOnUnownedPr: "git worktree list --porcelain; .a11y-owner per stamped tree (withNamedOwners -- ownerOfPr's stamp rung)",
  conditionalOnClaimedRows: "git rev-parse/log per claimed branch; git status/rev-list per QUIET claimed worktree;"
    + " systemctl --user show herdr.service (claim-stalled)",
});
