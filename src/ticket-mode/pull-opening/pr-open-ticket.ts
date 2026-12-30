// @ts-check
/**
 * A ticket-mode check never arms a pull request: arming is a merge, and a ticket worker never merges. Nothing here imports `pr-open.ts`, which imports this file.
 * `ticketClosesReport` is re-exported from here for the callers that took it from this file; it lives in the leaf `ticket-references.ts`, which CI's own `closes` report reads too.
 */

import { existsSync } from "node:fs";

import { hostSettingsOf, TICKET_ENV } from "../worktree-command.ts";
import type { StepCheck, StepVerdict,TicketChecks, TicketChecksInputs, TicketContext, TicketEnvironment, TicketReadDependencies } from "./pr-open-ticket.types.ts";
import { changesetCheck } from "./pr-open-ticket/changeset-check.ts";
import { gitOrNull } from "./pr-open-ticket/git-answer.ts";
import { withStackedBase } from "./pr-open-ticket/recorded-stack-base.ts";
import { regionCheck } from "./pr-open-ticket/region-check.ts";
import { contextOf } from "./pr-open-ticket/run-context.ts";
import { localReviewStep,ownerRefusal, ticketBaseRefusal, ticketDraftRefusal } from "./pr-open-ticket/run-refusals.ts";
import { regionOf,trackerOf } from "./pr-open-ticket/ticket-region.ts";
import { stackedBaseCheck } from "./stacked-base-check.ts";

export { ticketClosesReport } from "../ticket-source/ticket-references.ts";

/**
 * THE TICKET, READ: the run's key and branch from the environment, the ticket and its files from the tracker, and the tree from `git`. Throws when
 * the ticket cannot be read or the run's branch is unset, and the caller refuses the create with the reason, as it does for an unreadable row.
 * The tracker's key is read only to make the two reads; nothing is written to the tracker and the key is never printed. Absence is not proof that the diff is inside its Region, so an unreadable ticket refuses the create.
 * @param environment the environment the run was started with
 * @param dependencies the seams the reads go through, each replaced by a test
 * @param dependencies.settings the host settings
 * @param dependencies.source the tracker, built from the settings
 * @param dependencies.git runs `git` in the tree `pr:open` runs in
 * @param dependencies.exists whether a file exists
 * @param dependencies.read reads the local review's record
 * @param dependencies.pulls reads a branch's pull requests, for a tree built on another branch
 * @param dependencies.head reads a pull request's head, for the same tree
 */
export async function readTicketContext(environment: TicketEnvironment, { settings = () => hostSettingsOf(environment), source = trackerOf, git, exists = existsSync, read, pulls, head }: TicketReadDependencies): Promise<TicketContext> {
  const key = environment[TICKET_ENV.key] ?? "";
  const branch = environment[TICKET_ENV.branch] ?? "";
  if (branch === "") throw new Error(`${TICKET_ENV.branch} is unset, so the branch the ticket's worktrees are made on is not known`);
  const host = settings();
  const tracker = await source(host);
  const ticket = await tracker.read(key);
  if (ticket === null) throw new Error(`the tracker has no ticket ${key}`);
  const region = await regionOf(tracker, ticket, host.plan);
  const tree = gitOrNull(git, ["rev-parse", "--show-toplevel"]);
  return withStackedBase(contextOf({ key, branch, host, tracker, region, tree, exists, read }), host, { pulls, head });
}

/**
 * THE CHECKS OF A TICKET'S PULL REQUEST, in the order a row's are made: the owner, the draft policy, the base, the stacked base (HEY-567), the review of the local diff (A11-440), the Region, and the changeset. The first refusal
 * stops the create, and the notes say what each check found. `base` is the `origin/<base>` the diff is read against, and `diff` the local tree's
 * changed files, read the way the body's checks read them.
 * @param mode the `gh pr` subcommand the create runs
 * @param rest the args handed to `gh pr <mode>`
 * @param given the ticket run's body and context, and the git reads and the diff the checks use
 * @param given.body the ticket run's body, the checks read
 * @param given.ticket the ticket run's context: its key, tree and Region text
 * @param given.git runs `git` in the tree `pr:open` runs in
 * @param given.base the `origin/<base>` the diff is read against
 * @param given.diff the local tree's changed files, read the way the body's checks read them
 * @param given.rootFiles the files at the root of the tree, when the caller has listed them
 * @param given.isSettled the pull request is merged or closed, so no check that reads its diff is made (HEY-543)
 */
export function ticketChecks(mode: string, rest: string[], given: TicketChecksInputs): TicketChecks {
  const { body, ticket, git, base, diff, rootFiles } = given;
  const early = ownerRefusal(ticket, git) ?? ticketDraftRefusal(mode, rest, ticket) ?? ticketBaseRefusal(mode, rest, git);
  if (early !== null) return { refusal: early, notes: [] };
  if (given.isSettled) return { refusal: null, notes: [] };
  return firstRefusal([
    () => stackedBaseCheck({ mode, rest, base: ticket.stackBase, git }),
    () => localReviewStep({ mode, body, ticket, git, base }),
    () => regionCheck(body, ticket, { git, base, rootFiles }),
    () => changesetCheck(body, diff, { hasChangesets: ticket.hasChangesets }),
  ]);
}

/**
 * Run the checks in order, each only when the ones before it passed: the first refusal stops them, and the notes of every check run so far are kept.
 * @param steps the checks, each made when its turn comes
 */
function firstRefusal(steps: readonly StepCheck[]): TicketChecks {
  const notes: string[] = [];
  for (const step of steps) {
    const verdict = noteOf(notes, step());
    if (verdict.refusal !== null) return { refusal: verdict.refusal, notes };
  }
  return { refusal: null, notes };
}

/**
 * Add a check's note to `notes`, when it has one, and give the check's verdict back.
 * @param notes the notes said so far
 * @param verdict the check's verdict
 */
function noteOf(notes: string[], verdict: StepVerdict): StepVerdict {
  if (verdict.note !== null) notes.push(verdict.note);
  return verdict;
}
