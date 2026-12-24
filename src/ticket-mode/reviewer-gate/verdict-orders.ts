/**
 * How the gate judges a pull request's checks, and the verdict order it words for a reviewer (HEY-91).
 *
 * @module
 */

import { join } from "node:path";
import { HOME_SETTINGS, settingsFileFromCheckout } from "../../project/project-config.ts";
import { newestPerName, withoutSupersededRuns } from "../../ci/newest-check-run.ts";
import { equivalentHeads } from "../../review/review-verdict.ts";
import { subjectMention } from "../../review/review-attribution.ts";

export const conclusionOf = (c: any) => String(c?.conclusion ?? c?.state ?? "").toUpperCase();

/**
 * `head8` is the head a reviewer would be reading; `key` is what the ORDER is keyed on -- the first eight characters of the PATCH id
 * (#3045), so an update-branch, a rebase or an amend, which make a new head with the same work, keep the key. It is `head8` only when
 * the patch could not be read. `all` is every full head whose patch equals the current head's, current first (`equivalentHeads`). `wait` is
 * `reviewWait`'s: `running` is a head whose checks an update-branch restarted, kept in the question because it adds no work.
 */
export type ReviewHeads = {head8: string, key: string, all: string[], wait: "settled" | "running"};

/** The reviewer's role file, relative to the project's settings root. */
const REVIEWER_ROLE_FILE = ".agent-org/roles/reviewer.md";

/** The fields a reviewer reads a pull request by: its head, its reviews and author, the rollup `settledGreenOf` reads, and the body whose `Partial: step N of M` line names the plan step it finishes (A11-175). */
export const REVIEW_PULL_FIELDS = "headRefOid,reviews,author,isCrossRepository,isDraft,statusCheckRollup,body";

/**
 * The name a rollup entry goes by: a check run's `name`, a commit status's `context`.
 * @param check the rollup entry
 */
const checkNameOf = (check: any): string => String(check?.name ?? check?.context ?? "");

/** The rollup of a pull request narrowed to the newest run per name, which is the only narrowing a question about its checks may ask of (`checksSettledGreen`), after the cancelled duplicates are set aside ({@link withoutSupersededRuns}).
 * @param pr the pull request
 */
const newestChecksOf = (pr: any): any[] => newestPerName(withoutSupersededRuns(Array.isArray(pr?.statusCheckRollup) ? pr.statusCheckRollup : []));

/** The checks `required` names, or every check when it names none: a null list was not read or could not be, and an empty one is a branch that requires nothing, which counts every check as `plugins/github/pulls/pull-feedback.ts` does (A11-175).
 * @param required the names the branch requires, or null when they were not read
 */
const requiredNames = (required: readonly string[] | null): string[] | null => (required === null || required.length === 0 ? null : [...required]);

/**
 * Whether a pull request's checks have settled green, read off its rollup narrowed to the newest run per name (the way `checksSettledGreen` asks). A pending check, or no check at all, is not
 * settled green. With `required`, the names of the checks the branch requires (A11-175), only those count: a required check that has not reported is not settled, and a check outside the list holds
 * nothing, red or running. With no list, or an empty one, every check counts.
 * @param pr the pull request
 * @param required the names of the checks the branch requires, or null when they were not read
 */
export function settledGreenOf(pr: any, required: readonly string[] | null = null): boolean {
  const names = requiredNames(required);
  const rollup = newestChecksOf(pr);
  if (names === null) return checksSettledGreen(rollup) === true;
  const counted = blockingChecks(rollup, names);
  return names.every((name) => counted.some((check) => checkNameOf(check) === name)) && checksSettledGreen(counted) === true;
}

/**
 * Is this PR's CI green enough to be worth a reviewer's turn?
 *
 * A DRAFT WITH A RED CHECK IS THE AUTHOR'S WORK, NOT THE REVIEWER'S -- `reviewer.md`'s lane is a SETTLED
 * draft, and waking a reviewer for a PR whose own tests are failing spends the org's most expensive turn
 * (worktree, acceptance command, re-derived numbers, mutation) on something the author is still moving.
 *
 * PENDING IS NOT GREEN AND NOT RED. A check still running means the answer is not knowable yet; this
 * returns `null` and the caller emits no order, so the next tick asks again. Reading pending as green
 * would wake the reviewer onto a moving head.
 * CALLERS MUST NARROW FIRST with newestPerName: GitHub unions superseded runs into statusCheckRollup, so a
 * raw read answers about every attempt ever made and one cancelled first try reads as a failure --
 * plugins/github/merge-flow/merge-queue.ts carried that defect until #634, and local/bounded-window-reads refuses it at the read.
 * @param rollup the checks, ALREADY narrowed to the newest run per name
 */
export function checksSettledGreen(rollup: any[] | null | undefined): boolean | null {
  if (!Array.isArray(rollup) || rollup.length === 0) return null;
  if (rollup.some(stillRunning)) return null;
  const bad = ["FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE", "ERROR"];
  return !rollup.some((c) => bad.includes(conclusionOf(c)));
}

export function stillRunning(check: any) {
  const status = String(check?.status ?? "").toUpperCase();
  return status === "IN_PROGRESS" || status === "QUEUED" || status === "PENDING";
}

/**
 * PURE. The rollup entries that can hold this pull request, given what is required.
 *
 * `null` required means "unreadable", and that is not the same as "nothing is required" -- the first must
 * consider every check (fail open), the second would consider none and go permanently silent. Keeping
 * them distinct is the whole reason `requiredCheckNames` returns `null` rather than `[]`.
 * @param rollup the rollup entries to narrow
 * @param required the names the branch requires, or null when they were not read
 */
export function blockingChecks(rollup: any[], required: string[] | null) {
  if (required === null) return rollup;
  return (rollup ?? []).filter((c) => required.includes(c?.name ?? c?.context));
}

/**
 * The checks that failed and that the branch does not require (A11-175), by name, once each: what a reviewer is told was left red because it held nothing. Empty with no list of required checks,
 * or an empty one, since then every check counts and none is left out. A check still running is not red.
 * @param pr the pull request
 * @param required the names of the checks the branch requires, or null when they were not read
 */
export function unrequiredRedOf(pr: any, required: readonly string[] | null = null): string[] {
  const names = requiredNames(required);
  if (names === null) return [];
  const red = newestChecksOf(pr).filter((check) => !names.includes(checkNameOf(check)) && checksSettledGreen([check]) === false);
  return [...new Set(red.map(checkNameOf))];
}

/**
 * The key a pull request's review orders carry, and the heads a verdict may sit at (#3045). A VERDICT IS VALID FOR A PATCH, NOT A SHA:
 * `key` is the patch id when `withPatchIds` read it and the head otherwise, which is this gate's behaviour before #2176.
 * @param pr the pull request
 * @param head the head the reviewer would read
 * @param wait whether the head's checks have settled or are running again
 */
export function reviewHeadsOf(pr: any, head: string, wait: "settled" | "running"): ReviewHeads {
  const patch = pr?.patchIds?.[head];
  return { head8: head.slice(0, 8), key: typeof patch === "string" ? patch.slice(0, 8) : head.slice(0, 8), all: equivalentHeads(pr), wait };
}

/**
 * The wording of the re-review order, TRUE OF WHICHEVER STATE THE PULL REQUEST IS IN (#2176). It used to
 * say "Draft" unconditionally, which is a false statement to a reviewer about the ready pull request this
 * cause now reaches. The order does not ask for a comment: the role file forbids one, and the verdict is the review `pr-review-verdict` posts. With `rowReviewSkill` (behind `ROW_REVIEW_SKILL_FLAG`) it names the skill by name, because Codex runs a skill only when the prompt names it, and a `~/.codex/skills/.system/review-agent` also exists.
 * @param pr the pull request
 * @param heads the heads the order names
 * @param heads.head8 the head a reviewer would be reading, first eight characters
 * @param heads.key the key the order is keyed on: the patch id, or the head
 * @param heads.all every full head whose patch equals the current head's, current first
 * @param heads.wait whether the head's checks have settled or are running again
 * @param options whether the row-review skill is named in the order
 * @param options.rowReviewSkill whether the order names the row-review skill
 */
export function awaitingVerdictPrompt(pr: any, { head8, key, all, wait }: ReviewHeads, { rowReviewSkill = false }: { rowReviewSkill?: boolean; } = {}) {
  const state = pr.isDraft ? "Draft" : "Ready (not a draft)";
  const checks = wait === "settled" ? "has settled green checks and no verdict at that head"
    : "has no verdict at that head, and its checks are re-running on a head that adds no work to the one before it";
  const same = sameAtHeadsNote(key, all);
  const role = reviewerRoleFile(pr);
  return `${state} ${subjectMention(pr)} at \`${head8}\` ${checks}.${same} `
    + (rowReviewSkill ? `Review it with the \`row-review\` skill, then post the verdict per ${role}.`
      : `Review it per ${role} and post the verdict as it says.`);
}

function sameAtHeadsNote(key: string, all: string[]): string {
  return all.length > 1
    ? ` Its patch (\`${key}\`) is the same at ${all.length} heads: a verdict at any of them stands, `
      + "so write yours at the head you actually read and do not re-review work you have already answered."
    : "";
}

/**
 * The reviewer's role file, as the order names it (#1142). A RELATIVE path is right only where the reviewer's checkout IS the project: a keyed
 * repository's reviewer works in its own review checkout, which has no `.agent-org/`, so a relative path sent it searching the whole home
 * directory for the file. A keyed pull request therefore names the file under the PROJECT root, where the declaration lives; the project's own
 * keeps the relative path it always had, unless its settings are kept apart from its checkout (HEY-2), when no review checkout holds them either.
 * @param pr the pull request
 */
export function reviewerRoleFile(pr: any): string {
  const keyed = pr.repoKey !== undefined && pr.repoKey !== "";
  return keyed ? join(HOME_SETTINGS, REVIEWER_ROLE_FILE) : settingsFileFromCheckout(REVIEWER_ROLE_FILE);
}
