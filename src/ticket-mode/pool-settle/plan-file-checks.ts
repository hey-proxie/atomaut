// @ts-check

/** The checks a planning run's plan is held to before it is attached: the files it may hold, its text against the ticket, its folder claims, and the refusals the board gives for them. */
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { byText } from "../../lib/text/by-text.ts";
import { afterMergeChecksRefusal } from "../after-merge/plan-section.ts";
import { accountRefusal } from "../brief-text/closed-work-account.ts";
import { plannedNarrowings } from "../narrowed-lines/narrowed-lines.ts";
import { findingsMiss, findingsRefusal, parseFindingsGiven, retriedUrls } from "../plan-claims/blocker-findings-check.ts";
import { CLAIMS_GIVEN_FILE, CLAIMS_RETRIED_FILE, folderClaimMisses, folderClaimRefusal, folderClaimRetriedRefusal, parseClaimsGiven, planClaimPaths } from "../plan-claims/path-claims.ts";
import { isConflictDefect, ticketDecisionsDefect } from "../plan-claims/plan-ticket-decisions.ts";
import { messageOf } from "../pool/pool-state.ts";
import { plannedMoves } from "../pool-ticket-text/after-merge-move.ts";
import { formatRefusalOf } from "../pool-ticket-text/pool-plan-send-back.ts";
import type { FormatRefusal } from "../pool-ticket-text/pool-plan-send-back.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { siblingsMiss } from "../sibling-results/plan-answer.ts";
import { missingBehaviour } from "../ticket-source/open-decisions.ts";
import { FINDINGS_GIVEN_FILE, FINDINGS_RETRIED_FILE } from "../worker-files/worker-files.ts";
import type { ChecksOptions, ClaimsRungChecks, MovesRungChecks, PlanChecks, PlannedFiles, PlanRungs, Refused, TextRungChecks } from "./plan-file-checks.types.ts";
import { PLAN_FILE_BYTES } from "./pool-outcome.ts";



/** The refusal of a plan that does not follow the ticket's Decisions, `defect` saying how. PURE. */
const decisionsRefusal = (defect: string): string => `the plan does not follow the ticket's Decisions: ${defect}`;

/**
 * A refusal the planner can fix, which goes back to it (A11-484). PURE.
 * @param refusal the words of the refusal the board gives
 */
const fixableByPlanner = (refusal: string): Refused => ({ refusal, planner: {} });

/**
 * A refusal of ticket `entry`'s plan as the send-back carries it, or null when its planner cannot fix it. PURE.
 * @param entry the run whose plan was refused
 * @param found the refusal of its plan: `refusal` its words, and `planner` set when its planner can fix it
 * @param found.refusal the words of the refusal
 * @param found.planner set when the planner can fix the plan
 */
export const sentBackRefusal = (entry: Entry, { refusal, planner }: Refused): FormatRefusal | null => (planner === undefined ? null : formatRefusalOf(entry, refusal, planner.moves));

/**
 * What the plan of the ticket `key`, written by the run whose files are in `runDirectory`, is checked against; `options.given` are the pull requests its entry was briefed with.
 * @param runDirectory the folder of the planning run's files
 * @param key the ticket's key
 * @param options what the plan is checked against
 * @param options.given the pull requests its entry was briefed with
 * @param options.read the ticket's text the planner read, when it was recorded
 * @param options.ticket the ticket as the board holds it
 * @param options.closed the work its closed pull requests held
 */
export const checksFor = (runDirectory: string, key: string, options: ChecksOptions): PlanChecks => {
  const { given, read, ticket, closed } = options;
  return ({ key, closed, ...(given !== undefined && { given }), retried: retriedFor(runDirectory, key), siblings: siblingsShownTo(runDirectory, key), ...claimsFor(runDirectory), claimsRetried: existsSync(join(runDirectory, CLAIMS_RETRIED_FILE)), ...(read !== undefined && { description: read.description }),
    screen: { description: read?.description ?? ticket.description, labels: ticket.labels } });
};

/**
 * The paths other tickets held when the run's brief was written (A11-212), from the list beside its outcome file in `runDirectory`. None when the file is missing: a run briefed before it, or one that was not a planning
 * run, is not checked. A file that is there but cannot be read, or is not a list, is a problem the plan is refused for, since the board wrote it and the folder claims cannot be checked without it.
 */
function claimsFor(runDirectory: string): Pick<PlanChecks, "claims" | "claimsProblem"> {
  const path = join(runDirectory, CLAIMS_GIVEN_FILE);
  return existsSync(path) ? claimsReadAt(path) : {};
}

function claimsReadAt(path: string): Pick<PlanChecks, "claims" | "claimsProblem"> {
  try {
    const claims = parseClaimsGiven(readFileSync(path, "utf8"));
    return claims === null ? { claimsProblem: `the list of paths other tickets held (${path}) is not a list, so the plan's folder claims cannot be checked` } : { claims };
  } catch (error) {
    return { claimsProblem: `the list of paths other tickets held (${path}) cannot be read (${messageOf(error)}), so the plan's folder claims cannot be checked` };
  }
}

/**
 * The sibling leftovers the brief of the run in `runDirectory` listed for the ticket `key` (HEY-656), from the list beside its outcome file. None when it listed none, or the file cannot be read: the brief's own list is
 * then unknown, and the plan is not held to it.
 */
function siblingsShownTo(runDirectory: string, key: string): readonly string[] {
  const path = join(runDirectory, FINDINGS_GIVEN_FILE);
  try {
    return parseFindingsGiven(textIfThere(path) ?? "[]")?.find((row) => row.key === key)?.siblings ?? [];
  } catch {
    return [];
  }
}

const textIfThere = (path: string): string | null => (existsSync(path) ? readFileSync(path, "utf8") : null);

/**
 * The addresses the stop hook's one automatic retry named for the ticket `key` (A11-207), from the mark it left beside the run's outcome file in `runDirectory`. None when it made no retry, or the mark cannot be read:
 * the refusal is then the plain one.
 */
function retriedFor(runDirectory: string, key: string): readonly string[] {
  const path = join(runDirectory, FINDINGS_RETRIED_FILE);
  try {
    return retriedUrls(textIfThere(path) ?? "{}")[key] ?? [];
  } catch {
    return [];
  }
}

/**
 * The files a planning run left in `planDirectory` to attach, the Before-merge lines the plan moves to After merge (A11-275) and the lines it narrows (HEY-452), or why they cannot be. Only plain markdown files are taken: a planning run is
 * unattended, so a link in its folder could point the board at a secret it would then upload. A plan that claims a folder another queued or running ticket writes into is refused, naming the narrower paths (A11-212), except that a claim on a folder of a ticket other than `key` is ignored (HEY-319),
 * and so is a move the board cannot write: a line the ticket does not hold under `### Before merge`, a reason that is not one of the three, or a missing or over-long `who`. So is a plan that leaves an After-merge line
 * naming nobody out of its `## After-merge checks` section, or names a runner there the board cannot record (A11-277). A refusal the planner can fix carries `planner`: it is sent back to the planner (A11-288, A11-484),
 * not ended on, and the After-merge checks one carries the plan's moves too. A plan folder the board cannot read, a claims file it cannot read and a plan that says it conflicts with a person's decision are not the planner's.
 * @param planDirectory the plan folder the planning run wrote
 * @param checks what the plan is checked against
 * @param checks.key the ticket's key
 * @param checks.given the pull requests its brief listed
 * @param checks.retried the addresses the stop hook's retry named for it
 * @param checks.siblings the sibling leftovers its brief listed
 * @param checks.claims the paths other tickets held when the brief was written
 * @param checks.claimsProblem why that list cannot be read, when it cannot
 * @param checks.claimsRetried whether the retry for a folder claim was made
 * @param checks.description the ticket's text the planner read
 * @param checks.screen the ticket's description and labels as the board holds them
 * @param checks.closed the work its closed pull requests held
 */
export function planFiles(planDirectory: string, checks: PlanChecks): PlannedFiles | Refused {
  const names = existsSync(planDirectory) ? readdirSync(planDirectory).toSorted(byText) : [];

  if (names.length === 0) return { refusal: `the planning run wrote no plan in ${planDirectory}` };
  const odd = oddPlanFileIn(planDirectory, names);
  if (odd !== undefined) return { refusal: `the plan folder ${planDirectory} holds ${odd}, which is not a markdown file of 1 MB or less, so nothing was attached` };
  const rung = planRungsOf(names.map((name) => readFileSync(join(planDirectory, name), "utf8")), checks);
  if ("refusal" in rung) return rung;
  return { files: names.map((name) => join(planDirectory, name)), moves: rung.moves, narrowings: rung.narrowings };
}

function oddPlanFileIn(planDirectory: string, names: readonly string[]): string | undefined {
  return names.find((name) => {
    const info = lstatSync(join(planDirectory, name));
    return !info.isFile() || !name.endsWith(".md") || info.size > PLAN_FILE_BYTES;
  });
}

function planRungsOf(texts: readonly string[], { key, given = [], retried = [], siblings = [], claims = [], claimsProblem, claimsRetried = false, description, screen, closed = [], allowsStatedConflict = false }: PlanChecks): PlanRungs {
  const textRung = planTextRungs(texts, { screen, given, retried, siblings, closed });
  if (textRung !== null) return textRung;
  const movesRung = planMovesRungs(texts, { description, screen, allowsStatedConflict });
  if ("refusal" in movesRung) return movesRung;
  return planClaimsRungs(texts, { key, claims, claimsProblem, claimsRetried }) ?? movesRung;
}

/**
 * Refuses a plan the planner can fix: one that does not settle a screen's behaviour, misses a finding its brief named, does not answer the sibling leftovers, or does not account for a closed pull request's work.
 * A screen's behaviour is settled by the planner, in the plan, when the ticket's own Grill did not: a plan that does not say so is not attached.
 * The work a closed pull request of this ticket held is carried over or dropped, item by item, in the plan.
 * @param texts the texts of the plan's files
 * @param checks what the plan is checked against
 * @param checks.screen the ticket's description and labels, when the board holds them
 * @param checks.given the pull requests its brief listed
 * @param checks.retried the addresses the stop hook's retry named
 * @param checks.siblings the sibling leftovers its brief listed
 * @param checks.closed the work its closed pull requests held
 */
function planTextRungs(texts: readonly string[], { screen, given, retried, siblings, closed }: TextRungChecks): Refused | null {
  const behaviour = screen === undefined ? null : missingBehaviour(texts, screen);
  if (behaviour !== null) return fixableByPlanner(behaviour);
  const miss = findingsMiss(texts, given);
  if (miss !== null) return fixableByPlanner(findingsRefusal(miss, given, retried));
  const unanswered = siblingsMiss(texts, siblings);
  if (unanswered !== null) return fixableByPlanner(unanswered);
  const account = accountRefusal(texts, closed);
  if (account !== null) return fixableByPlanner(account);
  return null;
}

/**
 * Checks a plan's Decisions and the lines it moves to After merge, and returns those moves when the plan passes.
 * A decision a person made overrides the plan: a plan that says it conflicts with one, or that does not say whether it follows them, is not attached.
 * A plan that says it conflicts with a person's decision is the person's; one that leaves out the section is the planner's to add.
 * With no text of the ticket to check against (a batch member no longer on the board), no line is moved, and the reviewer's rule keeps such a line from blocking.
 * Each After-merge line that names nobody to run it is given a runner by the plan, and every runner the plan names is one the board can send a check to.
 * @param texts the texts of the plan's files
 * @param checks what the plan is checked against
 * @param checks.description the ticket's text the planner read, when there is one
 * @param checks.screen the ticket's description and labels as the board holds them
 * @param checks.allowsStatedConflict whether a stated conflict passes, as it does for a held plan a new Decision may have accepted (HEY-589)
 */
function planMovesRungs(texts: readonly string[], { description, screen, allowsStatedConflict }: MovesRungChecks): PlanRungs {
  const defect = description === undefined ? null : ticketDecisionsDefect(texts, description);
  if (defect !== null && !(allowsStatedConflict && isConflictDefect(defect))) return isConflictDefect(defect) ? { refusal: decisionsRefusal(defect), contradicts: true } : fixableByPlanner(decisionsRefusal(defect));
  const planned = description ?? screen?.description;
  const moved = planned === undefined ? { moves: [] } : plannedMoves(texts, planned);
  if ("refusal" in moved) return fixableByPlanner(moved.refusal);
  const checks = planned === undefined ? null : afterMergeChecksRefusal(texts, planned, moved.moves);
  if (checks !== null) return { refusal: checks, planner: { moves: moved.moves } };
  const narrowed = planned === undefined ? { narrowings: [] } : plannedNarrowings(texts, planned);
  if ("refusal" in narrowed) return fixableByPlanner(narrowed.refusal);
  return { moves: moved.moves, narrowings: narrowed.narrowings };
}

/**
 * Refuses a plan that claims a folder another ticket holds, naming the narrower paths it can take.
 * A claims file that is there but cannot be read is not taken as an empty list, so the plan is not attached unchecked.
 * @param texts the texts of the plan's files
 * @param checks what the plan's folder claims are checked against
 * @param checks.key the ticket's key
 * @param checks.claims the paths other tickets held when the brief was written
 * @param checks.claimsProblem why that list cannot be read, when it cannot
 * @param checks.claimsRetried whether the retry for a folder claim was made
 */
function planClaimsRungs(texts: readonly string[], { key, claims, claimsProblem, claimsRetried }: ClaimsRungChecks): Refused | null {

  if (claimsProblem !== undefined) return { refusal: claimsProblem };
  const folders = folderClaimMisses(texts.flatMap((text) => planClaimPaths(text, key)), claims);
  if (folders.length > 0) return fixableByPlanner(claimsRetried ? folderClaimRetriedRefusal(folders) : folderClaimRefusal(folders));
  return null;
}
