/**
 * Split out of `src/org-health/fleet-build-readings.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: BoardTruthPairIo, REMEDY, boardTruthOfferCount, boxesBehindOf, copiesToCompare, filingText, isPairKeyOn, realBoardTruthPairIo, releaseBehindReadings, rowCovering. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { stateEntryPath } from "../host-config.ts";
import { READY_LABEL, STATE_LABELS } from "../claim-labels.ts";
import { ANSWER_PREFIX, BACKLOG_LABEL } from "../project-vocabulary.ts";
import { homeProjectDeclaration } from "../project-config.ts";
import { repoVerdict } from "../release-behind-main.ts";
import { FAILURE_CLASSES_PATH, CLASS_LABEL_PREFIX, newestOccurrence } from "../class-repeat.ts";
import {
  FLEET_BUILD_INCIDENT_LINE, FLEET_BUILD_MIXED_HOURS, MAX_REASON_CHARS, SIGNALS, clear,
  type Reading, unknown,
} from "./thresholds.ts";
import { CLAIM_REFUSAL_STORM_MINUTES, CLAIM_REFUSAL_STORM_REFUSALS } from "./overdue-readings.ts";
import {
  BOARD_TRUTH_PAIRS_FILE, BOARD_TRUTH_PAIR_FLAG, type CopyPair,
} from "./board-truth-and-access-readings.ts";
import {
  APPROVED_DIRTY_MINUTES, APPROVED_DIRTY_SIGNAL, CANARY_STATE_FILE, HOLDS_PER_PR,
  HOLDS_PER_PR_SIGNAL, SAME_WAY_RERUN_SIGNAL,
} from "./claim-and-tick-readings.ts";
import { APPROVED_REQUIRED_MINUTES, APPROVED_REQUIRED_SIGNAL } from "./hold-and-rerun-readings.ts";
import { machineryFlagOn, parseCanaryState } from "../ticket-mode/seat-prompt/canary-state.ts";

/** The box count the incident's title names (`Mixed Windows build across the fleet: <n> boxes behind <target>`), as the reading says it. */
export const boxesBehindOf = (title: string): string => {
  const count = /(\d+) boxes? behind/.exec(title);
  return count ? `${count[1]} boxes behind` : "box count not in its title";
};

/** What a prompt says about each signal, in the chairman's words where they have them. */
export const REMEDY = (Object.freeze({
  [SIGNALS.NO_MERGE]: "Nothing is landing while something could. Find which link is stuck (a green PR with no approval, an engineer pool that "
    + "cannot claim, a queue ruleset, a stopped tick), then FIX IT or FILE IT `" + READY_LABEL + "` WITH AN OWNER in this turn.",
  [SIGNALS.RED_PR]: "A red PR was ordered to its owner on its first red and nothing came of it. Read why (`gh pr checks <n>`), then fix it, "
    + "re-lane it by putting the label of a session that can on the PR (`pr-checks-failing` names the label shape), or close it if it is abandoned.",
  [SIGNALS.REFUSED_ROW]: "`product-manager` was told at 15 ticks and the claim is still refused. The refusal text is quoted: read whose tree "
    + "it is (`pnpm run worktree:whose -- <path>`), and free the row or take it off the shelf.",
  [SIGNALS.PRIMARY]: "`primary-stale` told you when this began and the primary is still behind. Every order the gate gives is given from the "
    + "primary's code, so the org has been running stale for this long: follow `primary-stale`'s own steps (save the diff first).",
  [SIGNALS.FLEET_IDLE]: "The fleet has captured nothing for a day and something needs it. Read why before anything else (`pnpm run fleet:status` is "
    + "`orchestrator`'s to run, not yours): a worker that cannot capture, a lab job that never started, or a row nobody dispatched. "
    + "`orchestrator` owns fleet and lab questions, so put the finding on the row and `" + ANSWER_PREFIX + "orchestrator` on it rather than running the fleet yourself.",
  [SIGNALS.COPIES]: "A declared copy no longer matches its original. Neither is known to be the right one: read both (`git log -3 -- <path>` for each), "
    + "then carry the change to the other side and move the commit in the copy's header. `agent-org-outward-edges.test.ts` is the exact check "
    + "and will go red on `main`'s next PR until you do.",
  [SIGNALS.OVERDUE]: "Each item named has been open longer than three times the median it takes to merge (a PR) or close (a claimed row), and nothing has merged "
    + "or closed it: a comment, a hold or a push does not stop this clock. The reason in brackets is a LABEL for who owes the next move, never an excuse: "
    + "`conflicted` and `red` are the owner's to fix, `awaiting-review` needs a verdict (`reviewer-<n>`, or `product-manager` when the PR has none), "
    + "`awaiting-author-draft` is its author's to mark ready, `unarmed` is `product-manager`'s, `held-on-purpose` is a hold or a freeze that may have outlived its "
    + "reason (read its `Waiting-for:`, and lift it if the condition is true). The owner may already have been ordered and nothing came of it: READ WHY "
    + "(`gh pr view <n>`), then unstick it, re-lane it by putting the label of a session that can on it, or close it if it is abandoned.",
  [SIGNALS.REVIEW_GATED_UNASKED]: "A red PR whose failing checks name a review as their remedy has had no reviewer ordered at its head for over two hours. The "
    + "gate has the answer and asked nobody: read why (`gh pr checks <n>`, and the `Cleared-by:` line each named check's summary carries), then order a reviewer "
    + "by hand, or re-lane the PR to a session that can, or make the check name a different remedy if the review is the wrong one.",
  [SIGNALS.STALE_WAIT]: "Each wait named still stands although the condition it declared is true: the reason is gone and the wait is a stall, not "
    + "health. The setter was ordered with the exact field to remove and did not. Remove it yourself (`pnpm run pr:hold -- <n> --session=<s> --release` "
    + "for a hold, `gh issue edit <n> --remove-label <label>` for a label, or the `Waiting-for:` line), or re-lane the item to a session that will.",
  [SIGNALS.ORDER_STALLED]: "Each order named has waited on a session that is busy for longer than the bound, and an order that waits is a stall nobody was told of "
    + "(#3406 held a green, approved draft this way). READ THE ORDER (`causeKey` names its cause and subject), then do what it asks yourself if it is a "
    + "finishing act (a ready-flip, a close-out), re-lane it by putting the label of a free session on the row or PR, or tell the busy session's owner what it "
    + "is not reading. A queue named is a standing seat's inbox whose oldest order is that old: that seat is never between tasks, so reduce what is sent to it.",
  [SIGNALS.POOL_LOW]: "An API pool is nearly spent. Every session on that account is about to sleep on its reset. READ WHICH CALLS SPENT IT before the "
    + "reset (a `gh` read is 1 point or more; `gh project item-*` and the board snapshot read the whole Project), prefer `gh api` REST reads for polling, "
    + "and do NOT switch to another account's `gh` config to get past it: which account a write is attributed to is `ceo`'s, and the pool comes back.",
  [SIGNALS.PANE_AT_PROMPT]: "Each pane named is waiting for a person to answer a prompt (Codex's working-directory picker, or a trust prompt), so the session in it has "
    + "not started and will not: the pane reports no failure. READ THE PANE (`herdr --session org pane read <pane> --source visible`), then answer it "
    + "if the session is still wanted (`herdr --session org pane send-keys <pane> Enter`), or close the workspace if it is not -- a reviewer whose pull "
    + "request is closed or merged is the second (`reviewer teardown` ends those by itself when it can see them). A trust prompt on a clone is the "
    + "reviewer's own codex config to edit, not a tick's.",
  [SIGNALS.TOOL_VERSION]: "Each runner named has run an older `agent-org` than the newest release for longer than one release cycle (the tag lag and the update path's interval, plus one more: the tick's for a checkout, `auto-update`'s for an installed tool), so \"the org runs the latest\" "
    + "is not true of it. READ `node src/lib/tool-version-agreement.ts` (or `host:check`) in the tool checkout for the whole list. A `tool` runner named `installed tool` is `current`, which `auto-update` (`atomaut update`) moves: "
    + "read `atomaut doctor` and the auto-update status for why it did not. A `tool` runner named `tool checkout` is the work-tick's `update-tool`, which should have moved the checkout to "
    + "the newest tag: read the tick's first journal line and why it did not. A `worktree` runner resolves a COPY of the dependency through its `node_modules`: until the removal row (#3534) merges it is the pin, "
    + "and after it a copy that is still there is stale (`pnpm install` in that worktree, or remove it). A `ci` runner names the version the last `ci.yml` run on `main` used: its lockfile's, or the tag its resolver step printed.",
  [SIGNALS.NODE_CANNOT_STRIP]: "Each `node` named cannot strip types (`process.features.typescript` is not `strip` or `transform`, or the binary could not be run), so any unit or script that runs a `.ts` "
    + "file with it dies at start: ADR 0043 Decision 8 chose upstream Node 24 for exactly this. READ `/usr/bin/node -p process.features.typescript` (and the path named), then reinstall upstream Node 24 "
    + "for the agent user (" + homeProjectDeclaration().tracker[0].repo + "#4388) or correct the `ExecStart` that names the wrong binary: a distro `nodejs +dfsg` package is the usual cause and it comes back with an apt upgrade. A host action for `orchestrator`.",
  [SIGNALS.SWEEP_OVERDUE]: "A declared repository has gone unread for longer than the sweep promises, so the pull requests and rows in it wait unseen. Find why its whole read "
    + "is not landing (a refused read or a paced skip in this tick's log, or the webhook queue that should have named it), then FIX IT: the next whole read stamps the repository and clears this.",
  [SIGNALS.TEAM_ACCESS]: "An org team holds a level on a repository that the project's declaration (`teamAccess.declaration` in `.agent-org/project.json`) does not give: `admin` anywhere it reaches, "
    + "or a level other than the declared one on a declared repository. DO NOT CHANGE THE TEAM'S LEVEL YOURSELF: it is an org-admin act, the chairman's. Read the declaration's own prose "
    + "for what the level should be, then put the repositories named on #928 and `" + ANSWER_PREFIX + "ceo` on the row that carries them, or open the pull request that declares the level if the declaration is the one that is wrong.",
  [SIGNALS.AUTO_OFF_REFUSING]: "The fleet's auto-off timer holds every shutdown back because the checkout it runs from is not `main`'s (`stale-checkout`), its `git fetch` failed (`fetch-failed`) or "
    + "the comparison could not be made (`cannot-tell`), so idle workers stay powered ON. It is loud by design and was unread: 2,569 refusals over twelve hours on 2026-10-06. READ THE REASON AND DETAIL "
    + "above, then have `orchestrator` (the first reader for fleet questions) bring the control plane's checkout to `main` or fix the fetch. DO NOT RUN `fleet:*` YOURSELF, and do not clear the record by "
    + "hand: it clears when a tick proceeds. Say on #928 what the refusal was and what ended it.",
  [SIGNALS.BOARD_TRUTH]: "Each row in the table disagrees with what is true of it, and the table names the FIELD that does. `product-manager` reads it first and fixes what a field fixes: CLOSE an epic whose "
    + "children are closed or a row whose closing PR merged, LIFT a wait that is already true, keep the ONE state label that is true. A row marked for its owner needs a judgment (a claim nobody holds, a duplicate): "
    + "release the claim or close the duplicate with the reason on the row. Do not script the repair, and post the day's table on #928 so a count of 0 is a statement and not silence.",
  [SIGNALS.STATE_LABEL]: `A row is in exactly ONE of ${STATE_LABELS.map((label) => `\`${label}\``).join(", ")}, and each row named is in none or in several. A row in none is absent from the `
    + "Ready lane, the claim pool and every label-keyed count, and `ready:audit`'s `labelless rows` could not see it while it held any other label at all. `product-manager` reads it first: PROMOTE a row in none "
    + `(\`${READY_LABEL}\` if it is startable, else \`${BACKLOG_LABEL}\`), and for a row in several keep the ONE that is true (\`epic\` REPLACES \`${BACKLOG_LABEL}\`, and so does \`parked\` ONLY while its wait is real: READ the wait first, and a \`Waiting-for:\` that is true, free text or absent, or a passed \`Not-before:\`, leaves \`parked\` untrue, #4230), by hand with the reason on the row. `
    + "Do not script the repair; read `ready:audit`'s `state labels` line for the count against what GitHub reports.",
  [SIGNALS.IDLE_WITH_OPEN_ROWS]: "Nobody is building and rows are open: each row named is the reason it is not being built, from a closed list. MOST ARE STATES THE ORG CHOSE (`BACKLOG`, `PARKED`, `EPIC`, "
    + "`BLOCKED_BY` an open row, `WAITING_FOR` a declared condition, `ANSWER_OWED`, `LANE`, `B4 overlaps`): read whether the one holding the most is still true, and PROMOTE or UNBLOCK it if it is not. "
    + "`NO_STATE_LABEL` and `TWO_STATE_LABELS` are `row-without-exactly-one-state`'s. **`READY_UNOFFERED` IS A DEFECT, NOT A STATE**: a `" + READY_LABEL + "` row the gate has no reason to withhold while no one works, "
    + "so the offer is wrong or is not being taken; read `work:tick`'s own output for it and FILE what you find `" + READY_LABEL + "` WITH AN OWNER in this turn. Rows waiting on a `Not-before:` date are counted and not named. "
    + "It clears the tick an engineer holds a row.",
  [SIGNALS.SHELVED_CIRCLE]: "A row B4 shelves against a pull request that WAITS ON THAT ROW is a circle: the row cannot be claimed while the PR is open on its file, and the PR cannot merge until the row closes. Each row and PR is named above, with the route from the PR "
    + "back to the row and why the PR is not counted as the row's own work. `product-manager` reads it first and breaks the circle at ONE end: the PR declares `Closes:` for the row it is the vehicle of (in a LAYER repository's PR the row is written QUALIFIED, "
    + "`<tracker owner/repo>#<n>`, because a bare number there is that repository's own issue and the gate drops it), or the row's Region is narrowed to files the PR does not touch. Do not lift the PR's hold to escape it: say on the row which end you broke.",
  [SIGNALS.RELEASE_FAILED]: "The newest `release.yml` run on `main` that concluded failed, and no later run has succeeded, so what merged since is NOT released and the tag the org follows is behind. "
    + "The job (and step) are named above: READ THE RUN'S LOG for that step before choosing. A cause that was TRANSIENT (a runner lost, a registry or network error) is retried from the SAME run: "
    + "`gh run rerun <run id> --failed -R <the repository in the URL above>`. A cause FIXED ON `main` since (the run is at an older sha) needs a NEW run, which a rerun of the old one does not give: "
    + "`gh workflow run release.yml --ref main -R <repository>`. If the cause is not fixed yet, FILE THE FIX `" + READY_LABEL + "` WITH AN OWNER in this turn. "
    + "Do not wait for the next changeset: a run is only ever started by a merge that carries one, so waiting leaves it red for as long as nobody merges one. It clears the tick a later run succeeds.",
  [SIGNALS.FLEET_BUILD_MIXED]: "An OPEN `incident` issue whose body carries `" + FLEET_BUILD_INCIDENT_LINE + "` has stood open for " + FLEET_BUILD_MIXED_HOURS + " hours or more, so the fleet has stayed on MIXED Windows builds that long and did not move forward. "
    + "The incident is named above with its box count and its age. READ THE INCIDENT and the fleet's build status before choosing: `fleet-watch` files it on the first mismatch and closes it only when the fleet reads one build. "
    + "Do not close the incident by hand to clear this; the signal clears when the incident is closed by the fleet, and a close the fleet did not earn only hides the mismatch. Offer the fix that moves the lagging boxes to the target build as a row, `" + READY_LABEL + "`, with an owner. "
    + "It clears the tick no open incident is over the bound.",
  [SIGNALS.RELEASE_BEHIND_MAIN]: "A repository's `main` holds a commit on a releasable path that no release carries, and the oldest is over a day old: a consumer is on the old version. The release, the oldest commit "
    + "and its pull request are named above. FIND WHY IT WAS NOT RELEASED before choosing: the pull request carried no changeset (`changeset-required` is the gate that stops that, and this repository may not have adopted it), "
    + "a release run failed after the merge (`release-run-failed` would be tripped too), or the change should not ship and its pull request lacks a `no-release: <reason>` line. Then ADD THE CHANGESET in a pull request "
    + "(`.changeset/<name>.md`) so the release run takes it, or put `no-release: <reason>` in the pull request's body if the change ships nothing, and FILE what you find `" + READY_LABEL + "` WITH AN OWNER in this turn. "
    + "It clears the tick a release is newer than the commit, and a commit a `no-release:` line declares is not counted.",
  [SIGNALS.CLASS_REPEAT]: "A class of failure in `" + FAILURE_CLASSES_PATH + "` now has a SECOND closed row, and a repeat means THE GUARD THE INDEX NAMES FAILED (or, where the guard is `null`, was never in force). "
    + "Do NOT fix the newest instance and stop: that is what the first one got. READ BOTH ROWS and the guard above, and decide which it is: the guard exists and did not fire (find why and fix it, so the NEXT instance is stopped), "
    + "the guard covers a narrower population than the class (widen it), or the second row is not the class at all (remove its `" + CLASS_LABEL_PREFIX + "<id>` label and say why on the row). "
    + "FILE what you find `" + READY_LABEL + "` WITH AN OWNER in this turn, and say on #928 which class it was. It is offered ONCE for this newest row: a third row under the class is a new offer, "
    + "and it stops being repeated after ninety minutes whether or not anyone acted, so the row you file is the record.",
  [SIGNALS.MILESTONE_CLOCK]: "The primary milestone is the chairman's goal, and for longer than two hours no row of it has been claimed or in a pull request: the outcome clock cannot see that, because it clocks only items that are being worked. "
    + "The oldest open row is named with its state and who owes its next move: THAT SESSION READS THIS ALARM, so route it (`" + ANSWER_PREFIX + "<session>` on the row), and do not act on the row yourself unless it is yours. "
    + "A parked or backlog row needs `product-manager` to PROMOTE it or say why not; a date-held row is correctly waiting, so ask whether another row of the milestone could start now; a blocked row's blocker is the row to read. "
    + "It is keyed on the milestone and the named row, so it is re-asked when the named row changes, and it clears the tick a row is claimed or a pull request opens against one.",
  [SIGNALS.WAIT_WITHOUT_REASON]: "Each item named holds a wait (`hold:*`, `" + ANSWER_PREFIX + "*`, the blocked label or `parked`) that says nothing about what it waits for, and nothing "
    + "has moved on it for hours (a `parked` row with no reason is named at once: the park with no reason is the defect). A wait nobody can check is how the 2026-10-02 freeze stood four hours after it ended. Ask its setter what ends it and write "
    + "`Waiting-for: <closed|merged|labelled <label>|unlabelled <label>> <#n>` on it, or remove the wait.",
  [SIGNALS.CLAIM_REFUSAL_STORM]: "More than " + CLAIM_REFUSAL_STORM_REFUSALS + " claims were refused inside " + CLAIM_REFUSAL_STORM_MINUTES + " minutes, so rows are Ready and no engineer can take them, which includes the one who would fix this. "
    + "The most frequent reason is quoted above: READ IT FIRST. A `COULD NOT DETERMINE` / `BEHIND THE RELEASE` reason is the stale-rule guard (`src/row-claim/stale-rule-guard.ts`) refusing from a checkout that is behind the newest release: "
    + "run `update-tool` in the tool checkout, or find why the release did not cut (`release-run-failed`). Any other reason is the claim's own rule: fix the cause or file it `" + READY_LABEL + "` with an owner in this turn, and "
    + "do not clear the signal by editing the ledger, which only hides the storm.",
  [SIGNALS.FLAG_WITHOUT_SWITCH]: "Each flag named shipped without its switch: the code reads it as OFF when absent, so the change it guards is merged and not running, and nobody decided that. "
    + "The chairman's rule (a11ign#928, 2026-10-12) is that a flagged change ships with its a11ign switch row, filed at the same time. For each key, file that row `" + READY_LABEL + "` WITH AN OWNER in this turn "
    + "(or find the one already filed and say so on it), naming the declaration file that carries the key and the value to set. `false` counts as decided, so a flag the org means to leave off is set to `false`, "
    + "not left absent. A flag switched by `machinery:flag` is not counted (`FLAGS_WITH_ANOTHER_HOME`); one that is, and should not be, is a change to that map and not to a declaration.",
  [SIGNALS.TICK_RECORD_UNWRITTEN]: "The tick could not write its record: a slow tick is recorded on one standing row (a comment the tick edits in place) and wakes nobody, so a write that fails is "
    + "this line and not an order per overrun. The reason is quoted above. A `units.tickRecordIssue` that is not declared is a change to the project declaration (`.agent-org/project.json`, the "
    + "first tracker's row); a refused `gh` write is the token or the row, and the next tick retries by itself. Do NOT clear it by deleting `tick-record.json`, which only hides the outage.",
  [SIGNALS.TICK_WALL_HIGH]: "The tick's wall is past its limit at the 95th percentile over the last 24 h: more than one tick in twenty overran. The figures are above (p50, p95, the slow ticks "
    + "recorded on the standing row, and `tick-overran` wakes per day, where slow reads 0 and killed is the one case that still wakes). This is a trend to read, not a tick to act on: open the "
    + "standing row's table (the longest phase of each slow tick is named there) and file one row for the phase that dominates, or say it is the host and not the code. A single overrun is never an order.",
  [SIGNALS.QUEUE_ENTRY_NO_RUN]: "A merge-queue entry's group never got its checks requested, so no run was ever created and the queue sat behind it (a11ign#5227, 50 minutes, 2026-10-12). The gate dequeues and "
    + "re-queues such an entry ONCE with no model turn (flag `queue.queueEntryNoRun`) and counts each; the count above is how often GitHub drops the event. An INCIDENT line is the same pull request with no run AGAIN "
    + "after that one re-queue, which the gate does not repeat: read why it came to (`why`), look at the pull request's merge-queue timeline and the repository's Actions status, re-queue it by hand "
    + "(`gh pr merge <n> --auto --merge` after the dequeue) if the queue is still stuck, and FILE what you find `" + READY_LABEL + "` WITH AN OWNER in this turn. "
    + "A count with no incident needs no act: it is the measurement, and `queue-entry-no-run.json` in the state directory keeps the day's number.",
  [SIGNALS.QUEUE_HEAD_AGE]: "The merge queue's position-1 entry has stood longer than the detector's limit, so everything behind it waits. The detail says whether any run exists on its group: none is "
    + "`queue-entry-no-run`'s shape (the gate re-queues it once, if its flag is on); a run that is queued or hung is the runner or the workflow, and a run that is red leaves the queue by itself. "
    + "Read the entry's pull request and its newest `merge_group` run before choosing, and FILE what you find `" + READY_LABEL + "` WITH AN OWNER in this turn. It clears the tick the head entry is younger than the limit or gone.",
  [SIGNALS.REQUIRED_RED_ON_5XX]: "The tick reran a required check once because its last error was a GitHub 5xx, not the code (`checks rerun on 5xx` in the ledger beside the delivery ledger). "
    + "A count with no incident needs no act: it is the measurement of how often GitHub breaks a required check, and the run ids are in the detail. A day that climbs is GitHub's and goes on the row that owns the rerun.",
  [SIGNALS.MANUAL_RERUNS]: "A person reran a run whose last error was a GitHub 5xx, so the detector did not answer it first: the switch `ci.rerunOn5xx` was off, the tick was not running, or it read the log differently. "
    + "Read each run's log, and if the tick should have rerun it FILE the miss `" + READY_LABEL + "` WITH AN OWNER in this turn; if the switch is simply off, say so on the switch row.",
  [APPROVED_DIRTY_SIGNAL]: "An approved pull request has been DIRTY (it conflicts with main) for more than " + APPROVED_DIRTY_MINUTES + " minutes and nobody has pushed to its head inside that window, so it cannot land and nothing is rebasing it. "
    + "The named PRs are above. Rebase each one onto main, or if its author is away, say so on the PR and name who takes it; a push to the head clears the finding, and so does a merge. "
    + "Do not clear it by approving again, which changes nothing about the conflict.",
  [HOLDS_PER_PR_SIGNAL]: "A pull request carries " + HOLDS_PER_PR + " or more `hold:` labels at once, so each hold is someone's stop on it and nobody is moving it. "
    + "For each named PR, read the holds, drop the ones that are no longer true, and name in a comment the one that still stops it and who lifts it.",
  [SAME_WAY_RERUN_SIGNAL]: "The last two runs on a pull request's head failed the same jobs, so another rerun repeats the same failure and answers nothing. "
    + "Read the failing job's log and fix the cause on the branch; do not rerun the job again until a push changes the code.",
  [APPROVED_REQUIRED_SIGNAL]: "An approved pull request has been held at REVIEW_REQUIRED for more than " + APPROVED_REQUIRED_MINUTES + " minutes, so it cannot land. The approval on its head does not count toward "
    + "the merge rule: usually a permission or a rule that excludes the approving identity, not a failing check. The named PRs are above. Read which rule or permission excludes the approver, say it on each PR, "
    + "and fix that setting (not the PR). A new head, a merge or a close clears the finding. Do not approve again, which changes nothing about the rule.",
}) as Readonly<Record<string, string>>);

/** agent-org#1670: the state the pair offers read and write: the canary's file, which holds the flag, and `BOARD_TRUTH_PAIRS_FILE`, both in the state directory. */
export type BoardTruthPairIo = { readCanary: () => string | null; readPairs: () => string | null; writePairs: (text: string) => void; };

/**
 * a11ign#5681 (agent-org#1716): THE OFFERS the board truth signal made this tick, for the canary: its tripped readings, one per offer (or one for the set-keyed order).
 * `null` when the signal was not read at all or any of its readings is unknown -- an unread board is never zero offers.
 */
export function boardTruthOfferCount(readings: Reading[]): number | null {
  const truth = readings.filter((r) => r.signal === SIGNALS.BOARD_TRUTH);
  if (truth.length === 0 || truth.some((r) => r.status === "unknown")) return null;
  return truth.filter((r) => r.status === "tripped").length;
}

/** Whether `BOARD_TRUTH_PAIR_FLAG` is on in the canary state `io` reads. An unreadable state reads OFF and is said through `log`. */
export function isPairKeyOn(io: BoardTruthPairIo, log: (line: string) => void): boolean {
  try {
    return machineryFlagOn(parseCanaryState(io.readCanary()), BOARD_TRUTH_PAIR_FLAG);
  } catch (error) {
    log(`org-health: ${CANARY_STATE_FILE} is unreadable (${String((error as Error).message).split("\n")[0].slice(0, MAX_REASON_CHARS)}); ${BOARD_TRUTH_PAIR_FLAG} reads OFF.\n`);
    return false;
  }
}

/** @returns the IO of a real tick: an absent file is `null`, and a write goes through a rename so a killed tick leaves the old file whole (`realCanaryIo`'s rule). */
export function realBoardTruthPairIo(): BoardTruthPairIo {
  const read = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : null);
  const pairsPath = () => stateEntryPath(BOARD_TRUTH_PAIRS_FILE);
  return {
    readCanary: () => read(stateEntryPath(CANARY_STATE_FILE)),
    readPairs: () => read(pairsPath()),
    writePairs: (text) => {
      const path = pairsPath();
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(`${path}.tmp`, text);
      renameSync(`${path}.tmp`, path);
    },
  };
}

/**
 * A tree that holds copy headers but NONE of their originals is an extracted tool, not a product checkout, and there is nothing to
 * compare it against: no reading, which is not "clear" and not "unknown" (a stated unknown here would repeat every tick forever).
 */
export function copiesToCompare(pairs: CopyPair[] | null): CopyPair[] | null | undefined {
  if (pairs !== null && pairs.length > 0 && pairs.every((pair) => pair.originalText === null)) return undefined;
  return pairs;
}

/**
 * SIGNAL 21 (#4128, class fix for a11ign/a11ign#4084): A DORA REPOSITORY'S `main` HOLDS A SHIPPED-PATH COMMIT THAT NO RELEASE CARRIES, AND THE OLDEST IS OVER 24 HOURS OLD. Beside
 * `release-run-failed` (signal 18), which sees a release that ran and failed; this sees one that never started. ONE READING PER TRIPPED REPOSITORY, each with its own discriminator
 * (`release-behind-main@<repo>@<oldest sha>`), so a later commit does not re-raise it and one repository's order does not re-key another's. The verdicts are `release-behind-main.ts`'s.
 * A repository whose read was refused is UNKNOWN, never clear, and its being unknown does not hide another's trip: a trip and the unknowns are both returned.
 */
export function releaseBehindReadings({ now, behind }: { now: number; behind: import("../release-behind-main.ts").RepoFact[] | null; }): Reading[] {
  const signal = SIGNALS.RELEASE_BEHIND_MAIN;
  if (behind === null) return [unknown(signal, "the dora repositories could not be listed, so no repository is known to be level with its releases")];
  const verdicts = behind.map((fact) => repoVerdict(fact, now));
  const tripped = verdicts.flatMap((v) => (v.verdict === "tripped"
    ? [{ signal, status: ("tripped" as const), firstTrippedAt: v.firstTrippedAt, discriminator: `${signal}@${v.discriminator}`, detail: v.detail }] : []));
  const unread = verdicts.filter((v) => v.verdict === "unknown");
  const unreadReading = unread.length === 0 ? [] : [unknown(signal, `${unread.map((v) => v.detail).join("; ")}, so those repositories are not known to be level with their releases`)];
  return tripped.length === 0 && unread.length === 0 ? [{ ...clear(signal), detail: verdicts.map((v) => v.detail).join("; ") }] : [...tripped, ...unreadReading];
}

/** The row a repeating group's class was already filed as, when that row covers the group's NEWEST occurrence (a later occurrence is a new offer, not covered); else `null`. */
export function rowCovering(classRepeat: { filings?: Record<string, import("../class-repeat.ts").Filing> }, group: import("../class-repeat.ts").ClassGroup): string | null {
  const filing = classRepeat.filings?.[group.id];
  return filing !== undefined && "filed" in filing && filing.covers === newestOccurrence(group).key ? filing.filed : null;
}

/** What the class row said about this offer: it was refused (and why, so `ceo` knows nothing was filed), or it exists for an EARLIER occurrence. Empty when nothing was tried. */
export function filingText(filing: import("../class-repeat.ts").Filing | undefined): string {
  if (filing === undefined) return "";
  return "refused" in filing
    ? `THE CLASS ROW WAS NOT FILED: \`row-file\` refused (${filing.refused}), so nobody has it. `
    : `A class row, ${filing.filed}, was filed for an earlier occurrence and does not cover this one. `;
}
