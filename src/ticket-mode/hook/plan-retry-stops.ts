/**
 * The one automatic retry a planner gets when its plan misses a blocker pull request or claims a folder other tickets write into: the check, the mark that makes it once, and the stale mark on the outcome.
 */
import { existsSync, lstatSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { parseOrder } from "../plan-claims/batch-order.ts";
import type { Order } from "../plan-claims/batch-order.types.ts";
import { findingsMiss, parseFindingsGiven, retryAsk } from "../plan-claims/blocker-findings-check.ts";
import type { FindingsGiven } from "../plan-claims/blocker-findings-check.types.ts";
import { CLAIMS_GIVEN_FILE, CLAIMS_RETRIED_FILE, claimsRetryAsk, folderClaimMisses, otherTicketFolders, parseClaimsGiven, planClaimPaths, siblingClaims } from "../plan-claims/path-claims.ts";
import type { ClaimsMiss, HeldClaim } from "../plan-claims/path-claims.types.ts";
import { PLAN_FILE_BYTES } from "../pool-settle/pool-outcome.ts";
import { siblingsMiss } from "../sibling-results/plan-answer.ts";
import { checkOutcome } from "../ticket-source/outcome.ts";
import { FINDINGS_GIVEN_FILE, FINDINGS_RETRIED_FILE, ORDER_FILE, OUTCOME_FILE, QUESTION_FILE, STALE_OUTCOME_FILE } from "../worker-files/worker-files.ts";
import type { PlanClaim, PlanMiss, PlanRef, RetryCall, RetryPaths } from "./plan-retry-stops.types.ts";
import { firstLine, refuse } from "./refusal.ts";
import type { HookResult } from "./refusal.types.ts";
import type { OutcomeRead, StopIo } from "./stop-types.types.ts";

/**
 * The plain markdown files of a plan folder of 1 MB or less, by name: the files the board attaches (`planFiles` in `pool-settle.ts`). Anything else it leaves out, and the board refuses the plan for it.
 * @param planDirectory the plan folder
 */
export function planFileNames(planDirectory: string): string[] {
  if (!existsSync(planDirectory)) return [];
  return readdirSync(planDirectory).toSorted(compareCodeUnits).filter((name) => {
    const info = lstatSync(join(planDirectory, name));
    return info.isFile() && name.endsWith(".md") && info.size <= PLAN_FILE_BYTES;
  });
}

/**
 * The one automatic retry of a plan that misses a blocker pull request (A11-207): a `planned` outcome, a brief that listed pull requests (`findings-given.json`), no retry made yet (`findings-retried.json`),
 * and a plan folder, without a question, whose plan files fail the check the board's settle step applies (`blocker-findings-check.ts`). The mark is written, the outcome is marked stale, and the stop is refused with the missing
 * addresses and the line form, which Claude Code hands back to the planner's own session. Null when the stop stands; a result allowing the stop, out loud, when the list or a plan cannot be read, since the
 * board's own check is the backstop. The `planned` outcome stays on disk while the planner fixes its plan, so it is marked stale, or the board would settle the refused plan.
 * @param ticketDirectory the run's ticket folder
 * @param read the outcome file as it was read
 * @param read.text its text
 * @param read.mtime its modification time in ms
 * @param io the filesystem the check reads and writes
 */
export function findingsRetry(ticketDirectory: string, { text, mtime }: OutcomeRead, io: StopIo): HookResult | null {
  const given = join(ticketDirectory, FINDINGS_GIVEN_FILE);
  const retried = join(ticketDirectory, FINDINGS_RETRIED_FILE);
  return isRetryDue(text, io, { given, retried }) ? findingsRetryCheck({ ticketDir: ticketDirectory, given, retried, mtime, io }) : null;
}

function findingsRetryCheck(call: RetryCall): HookResult | null {
  try {
    return planFindingsCheck(call);
  } catch (error) {
    return { code: 0, say: [`ticket:hook: could not check the plan against ${call.given} (${firstLine(error)}), so the stop is ALLOWED and the board's check decides.`] };
  }
}

function planFindingsCheck(call: RetryCall): HookResult | null {
  const rows = parseFindingsGiven(call.io.read(call.given));
  if (rows === null) return { code: 0, say: [`ticket:hook: ${call.given} is not a list of tickets, so the plan was not checked and the stop is ALLOWED.`] };
  const misses = findingsMisses(rows, call.io);
  if (misses.length === 0) return null;
  return refuseFindingsMisses(call, misses);
}

function findingsMisses(rows: FindingsGiven, io: StopIo): PlanMiss[] {
  return rows.flatMap(({ key, planDir: planDirectory, urls, siblings = [] }) => {
    const isAsked = !io.exists(join(planDirectory, QUESTION_FILE)) && urls.length + siblings.length > 0;
    const texts = isAsked ? io.planNames(planDirectory).map((name) => io.read(join(planDirectory, name))) : [];
    if (texts.length === 0) return [];
    const missing = findingsMiss(texts, urls)?.missing ?? [];
    const unanswered = siblingsMiss(texts, siblings);
    return unanswered === null && missing.length === 0 ? [] : { key, planDir: planDirectory, missing, ...(unanswered !== null && { siblings: unanswered }) };
  });
}

function refuseFindingsMisses(call: RetryCall, misses: readonly PlanMiss[]): HookResult {
  const { ticketDir: ticketDirectory, retried, mtime, io } = call;
  const missing = Object.fromEntries(misses.map(({ key, missing: lacks }) => [key, lacks]));
  io.write(retried, `${JSON.stringify({ at: Date.now(), missing })}\n`);
  io.write(join(ticketDirectory, STALE_OUTCOME_FILE), `${mtime}\n`);
  return refuse(retryAsk(misses, join(ticketDirectory, OUTCOME_FILE)));
}

function isRetryDue(outcomeText: string, io: StopIo, { given, retried }: RetryPaths): boolean {
  if (io.exists(retried) || !io.exists(given)) return false;
  const checked = checkOutcome(outcomeText);
  return !("problem" in checked) && checked.outcome.kind === "planned";
}

/**
 * The one automatic retry of a plan that claims a folder other tickets write into (A11-212) or another ticket's own folder (HEY-319): a `planned` outcome, a brief that listed the paths other tickets hold, no retry made yet,
 * and a plan folder, without a question, whose paths fail the check the board's settle step applies (`path-claims.ts`). For a batch the tickets are also checked against each other, unless the batch's `order.json` orders
 * them. The mark is written, the outcome is marked stale, and the stop is refused with the folders and the narrower forms. Null when the stop stands; a result allowing the stop, out loud, when the list cannot be read, since the
 * board's own check is the backstop. The `planned` outcome stays on disk while the planner narrows its plan, so it is marked stale, or the board would settle the refused plan.
 * @param ticketDirectory the run's ticket folder
 * @param read the outcome file as it was read
 * @param read.text its text
 * @param read.mtime its modification time in ms
 * @param io the filesystem the check reads and writes
 */
export function claimsRetry(ticketDirectory: string, { text, mtime }: OutcomeRead, io: StopIo): HookResult | null {
  const given = join(ticketDirectory, CLAIMS_GIVEN_FILE);
  const retried = join(ticketDirectory, CLAIMS_RETRIED_FILE);
  return isRetryDue(text, io, { given, retried }) ? claimsRetryCheck({ ticketDir: ticketDirectory, given, retried, mtime, io }) : null;
}

function claimsRetryCheck(call: RetryCall): HookResult | null {
  try {
    return claimsCheck(call);
  } catch (error) {
    return { code: 0, say: [`ticket:hook: could not check the plan against ${call.given} (${firstLine(error)}), so the stop is ALLOWED and the board's check decides.`] };
  }
}

function claimsCheck(call: RetryCall): HookResult | null {
  const { ticketDir: ticketDirectory, given, io } = call;
  const held = parseClaimsGiven(io.read(given));
  if (held === null) return { code: 0, say: [`ticket:hook: ${given} is not a list of held paths, so the plan was not checked and the stop is ALLOWED.`] };
  const plans = planClaims(ticketDirectory, io);
  if (plans === null) return { code: 0, say: [`ticket:hook: the list of this run's plan folders beside ${given} is missing or is not a list, so the plan was not checked and the stop is ALLOWED.`] };
  const misses = claimMisses(plans, held, io);
  if (misses.length === 0) return null;
  return refuseClaimMisses(call, misses);
}

function claimMisses(plans: NonNullable<ReturnType<typeof planClaims>>, held: readonly HeldClaim[], io: StopIo): ClaimsMiss[] {
  const order = batchOrder(plans, io);
  return plans.flatMap(({ key, planDir: planDirectory, paths, others }) => {
    const folders = folderClaimMisses(paths, [...held, ...siblingClaims(key, plans, order)]);
    return folders.length === 0 && others.length === 0 ? [] : { key, planDir: planDirectory, folders, others };
  });
}

function refuseClaimMisses(call: RetryCall, misses: readonly ClaimsMiss[]): HookResult {
  const { ticketDir: ticketDirectory, retried, mtime, io } = call;
  const asked = misses.flatMap(({ folders, others }) => [...folders, ...others].map(({ folder }) => folder));
  io.write(retried, `${JSON.stringify({ at: Date.now(), folders: asked })}\n`);
  io.write(join(ticketDirectory, STALE_OUTCOME_FILE), `${mtime}\n`);
  return refuse(claimsRetryAsk(misses, join(ticketDirectory, OUTCOME_FILE)));
}

/**
 * The order a batch planner wrote beside its tickets' plan folders (`order.json`), or null for a ticket planned alone, a batch that wrote none yet, or one the board would refuse (which sequences nothing).
 * @param plans the plans of the run's tickets
 * @param io the filesystem the read uses
 */
function batchOrder(plans: readonly PlanRef[], io: StopIo): Order | null {
  if (plans.length < 2) return null;
  const file = join(dirname(plans[0].planDir), ORDER_FILE);
  if (!io.exists(file)) return null;
  const parsed = parseOrder(io.read(file), plans.map(({ key }) => key));
  return "order" in parsed ? parsed.order : null;
}

/**
 * The plans of a planning run, by ticket: each ticket's plan folder and the paths its plan claims, from the list the brief wrote beside the outcome (it names every ticket of the run and its plan folder).
 * A ticket with a question, or with no plan file, claims none. Null when the list is missing or is not one.
 * @param ticketDirectory the run's ticket folder
 * @param io the filesystem the check reads
 */
function planClaims(ticketDirectory: string, io: StopIo): PlanClaim[] | null {
  const listed = join(ticketDirectory, FINDINGS_GIVEN_FILE);
  const rows = io.exists(listed) ? parseFindingsGiven(io.read(listed)) : null;
  return rows === null ? null : rows.map(({ key, planDir: planDirectory }) => {
    const names = io.exists(join(planDirectory, QUESTION_FILE)) ? [] : io.planNames(planDirectory);
    const texts = names.map((name) => io.read(join(planDirectory, name)));
    return { key, planDir: planDirectory, paths: texts.flatMap((text) => planClaimPaths(text, key)), others: texts.flatMap((text) => otherTicketFolders(text, key)) };
  });
}

