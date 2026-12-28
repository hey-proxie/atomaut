/** Reads the plan files a ticket holds: the text of each, the stamp of the plan a run was written against, and the plan files the tracker holds for it. */
import { mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { planDecisionsOf } from "../plan-claims/plan-decisions.ts";
import { parseStamp, urlsNamedIn } from "../plan-claims/plan-stamp.ts";
import { stepSectionText } from "../plan-claims/plan-step-sections.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { PLAN_FILE_BYTES } from "../pool-settle/pool-outcome.ts";
import type { PlannedAgainst } from "../queue/queue-ticket-text.types.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";

/**
 * The plan's text for step `step` of ticket `key`, read from the plan files `planFiles` downloaded for it, or null when this machine names no plan, no plan file is there, or none has a section for
 * that step (A11-175). Reads the folder and downloads nothing: a reviewer is briefed without a round trip to the tracker, and a plan the run was queued with is there. A plan file that cannot be read
 * has no plan to quote: the reviewer is told so.
 * @param context the pool's context
 * @param key the ticket's key
 * @param step the number of the step
 */
export function planStepSection(context: PoolContext, key: string, step: number): string | null {
  return stepSectionOrNull(context, key, step);
}

function stepSectionOrNull(context: PoolContext, key: string, step: number): string | null {
  try {
    return firstPlanSection(context, key, step);
  } catch {
    return null;
  }
}

function firstPlanSection(context: PoolContext, key: string, step: number): string | null {
  for (const text of planTexts(context, key)) {
    const section = stepSectionText(text, step);
    if (section !== null) return section;
  }
  return null;
}

/** How the words for a plan the board could not read begin: `isPlanUnreadable` tells them from a plan's decisions (A11-290). */
const PLAN_UNREADABLE_START = "The board could not read this ticket's plan";

/** Whether `text` is the reviewer's words for a plan the board could not read, and not a plan's decisions. */
export const isPlanUnreadable = (text: string): boolean => text.startsWith(PLAN_UNREADABLE_START);

/**
 * What the reviewer is told when the board could not read a ticket's plan (A11-257). A plan it cannot read may hold decisions that bind the reviewer, and silence would read as a plan with none, so the reviewer is told, and does not
 * request changes on a point the plan may have decided.
 * @param why why the plan could not be read
 */
export const planUnreadableWords = (why: string): string =>
  `${PLAN_UNREADABLE_START} (${why}), so the plan's decisions are not given to you here. A point the plan may have decided is not yours to request changes on: write a "Note (not a finding)" about it and approve on that point.`;

/**
 * The decisions the plan files of ticket `key` record (A11-257), quoted as the plan words them, or null when this machine names no plan, no plan file is there, or none records a decision. Reads the folder and downloads nothing, as
 * {@link planStepSection} does. A plan file that cannot be read is not a plan with no decisions: the answer is {@link planUnreadableWords}, which the reviewer is given in their place, and the failure is logged.
 * @param context the pool's context
 * @param key the ticket's key
 */
export function planDecisions(context: PoolContext, key: string): string | null {
  try {
    const found = [...planTexts(context, key)].map(planDecisionsOf).filter((text): text is string => text !== null);
    return found.length === 0 ? null : found.join("\n\n");
  } catch (error) {
    log(`${key}: ${messageOf(error)}, so its reviewer is told the plan's decisions are unknown`);
    return planUnreadableWords(messageOf(error));
  }
}

/**
 * The text of each plan file `planFiles` downloaded for ticket `key`, by file name: none when this machine names no plan, no plan folder is there, or a file is over {@link PLAN_FILE_BYTES}. Reads the folder
 * and downloads nothing. THROWS, naming the file, when a plan file or the folder cannot be read: a plan the board cannot read is not a ticket with no plan, and a caller that must not mistake the two lets it through.
 * @param context the pool's context
 * @param key the ticket's key
 */
export function* planTexts(context: PoolContext, key: string): Generator<string> {
  const { settings } = context;
  if (settings.plan === null) return;
  const pattern = new RegExp(settings.plan);
  const directory = join(ticketDirectory(settings, key), "paths");
  const matching = (planNamesIn(directory) ?? []).filter((each) => pattern.test(each));
  for (const name of matching) {
    const text = readPlanFile(join(directory, name));
    if (text !== null) yield text;
  }
}

function planNamesIn(directory: string): string[] | null {
  try {
    return readdirSync(directory).toSorted(compareCodeUnits);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new Error(`its plan folder could not be read (${messageOf(error)})`, { cause: error });
  }
}

/**
 * A plan file's text, or null for one over {@link PLAN_FILE_BYTES}. Throws, naming the file, for one that cannot be read.
 * @param path the plan file
 */
function readPlanFile(path: string): string | null {
  try {
    return statSync(path).size > PLAN_FILE_BYTES ? null : readFileSync(path, "utf8");
  } catch (error) {
    throw new Error(`its plan file ${basename(path)} could not be read (${messageOf(error)})`, { cause: error });
  }
}

/**
 * The title a downloaded file was attached under: the tracker may put a counter in front of it (`attachment-3-<title>`). PURE.
 * @param path the downloaded file
 */
export const titleOfDownload = (path: string): string => basename(path).replace(/^attachment-\d+-/, "");

/**
 * The plan stamp among a ticket's downloaded plan files, with the pull requests its `## What the blockers found` section names, or null when no plan file holds a stamp.
 * @param files the ticket's downloaded files
 * @param plan the pattern a plan file's title matches, or null when this machine names no plan
 */
export function plannedAgainstIn(files: readonly string[], plan: string | null): PlannedAgainst | null {
  if (plan === null) return null;
  const pattern = new RegExp(plan);
  for (const file of files) {
    const planned = pattern.test(basename(file)) && statSync(file).size <= PLAN_FILE_BYTES ? plannedAgainstOf(readFileSync(file, "utf8")) : null;
    if (planned !== null) return planned;
  }
  return null;
}

function plannedAgainstOf(text: string): PlannedAgainst | null {
  const stamp = parseStamp(text);
  return stamp === null ? null : { ...stamp, named: urlsNamedIn(text) };
}

/**
 * The plan files the tracker holds for a ticket, downloaded to a folder of their own so a plan's name never reaches the ticket's brief. None when this
 * machine names no plan. Throws when the tracker refuses the download, which is the failure a run's plan reports as its own (A11-125).
 * @param context the pool's context
 * @param ticket the ticket whose plan files are downloaded
 */
export async function planFiles(context: PoolContext, ticket: Ticket): Promise<readonly string[]> {
  const { settings, source } = context;
  if (settings.plan === null) return [];
  const directory = join(ticketDirectory(settings, ticket.key), "paths");
  mkdirSync(directory, { recursive: true });
  return source.download(ticket, directory);
}
