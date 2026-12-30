/** Reads the plan files a ticket holds: the text of the current one, the stamp of the plan a run was written against, and the plan files the tracker holds for it. */
import type { Dirent } from "node:fs";
import { mkdirSync, readdirSync, readFileSync, renameSync, statSync } from "node:fs";
import { basename, join } from "node:path";

import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { PREVIOUS_PLAN_DIR } from "../brief-text/brief-ticket-text.ts";
import { isPlanFile, latestPlanOf, titleOfDownload } from "../plan-claims/current-plan.ts";
import type { PlanCandidate } from "../plan-claims/current-plan.types.ts";
import { planDecisionsOf } from "../plan-claims/plan-decisions.ts";
import { parseStamp, urlsNamedIn } from "../plan-claims/plan-stamp.ts";
import { stepSectionText } from "../plan-claims/plan-step-sections.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { PLAN_FILE_BYTES } from "../pool-settle/pool-outcome.ts";
import type { PlannedAgainst } from "../queue/ticket-reads/queue-ticket-text.types.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { claimPlanFolder, sortedPlanFolder } from "./plan-folder.ts";
import type { PlanFolder, SettledPlanFolder } from "./plan-folder.types.ts";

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
    return currentSection(context, key, step);
  } catch {
    return null;
  }
}

function currentSection(context: PoolContext, key: string, step: number): string | null {
  const text = currentPlanText(context, key);
  return text === null ? null : stepSectionText(text, step);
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
 * The decisions the current plan of ticket `key` records (A11-257), quoted as the plan words them, or null when this machine names no plan, no plan file is there, or none records a decision. Reads the folder and downloads nothing, as
 * {@link planStepSection} does. A plan file that cannot be read is not a plan with no decisions: the answer is {@link planUnreadableWords}, which the reviewer is given in their place, and the failure is logged.
 * @param context the pool's context
 * @param key the ticket's key
 */
export function planDecisions(context: PoolContext, key: string): string | null {
  try {
    const text = currentPlanText(context, key);
    return text === null ? null : planDecisionsOf(text);
  } catch (error) {
    log(`${key}: ${messageOf(error)}, so its reviewer is told the plan's decisions are unknown`);
    return planUnreadableWords(messageOf(error));
  }
}

/**
 * The text of the current plan (`currentPlanOf`) among the files `planFiles` downloaded for ticket `key`, or null when this machine names no plan, no plan folder is there, or no file in it is a plan within its size. Reads
 * the folder and downloads nothing. THROWS, naming the file, when a plan file or the folder cannot be read: a plan the board cannot read is not a ticket with no plan, and a caller that must not mistake the two lets it through.
 * @param context the pool's context
 * @param key the ticket's key
 */
export function currentPlanText(context: PoolContext, key: string): string | null {
  const { settings } = context;
  if (settings.plan === null) return null;
  const directory = join(ticketDirectory(settings, key), "paths");
  const current = currentPlanOf((planNamesIn(directory) ?? []).map((name) => join(directory, name)), settings.plan);
  return current === null ? null : readPlanFile(current);
}

function planNamesIn(directory: string): string[] | null {
  try {
    return entriesIn(directory).map(({ name }) => name);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new Error(`its plan folder could not be read (${messageOf(error)})`, { cause: error });
  }
}

const entriesIn = (directory: string): Dirent[] => readdirSync(directory, { withFileTypes: true });

/**
 * The current plan among `files`: of those whose title matches `plan` and that are within {@link PLAN_FILE_BYTES}, the one `latestPlanOf` picks. Null when none qualifies. THROWS, naming the file, when a candidate cannot be
 * read: the board then cannot know which is current. This is the one function that picks a plan file (HEY-587).
 * @param files the paths of the files to pick from
 * @param plan the pattern a plan file's title matches
 */
export function currentPlanOf(files: readonly string[], plan: string): string | null {
  return latestPlanOf(files.filter((file) => isPlanFile(file, plan)).map(candidateOf).filter((each) => each !== null));
}

function candidateOf(path: string): PlanCandidate | null {
  try {
    const { size, mtimeMs } = statSync(path);
    return size > PLAN_FILE_BYTES ? null : { path, text: readFileSync(path, "utf8"), writtenAt: mtimeMs };
  } catch (error) {
    throw new Error(`its plan file ${basename(path)} could not be read (${messageOf(error)})`, { cause: error });
  }
}

/**
 * A plan file's text, or null for one over {@link PLAN_FILE_BYTES}. THROWS, naming the file, for one that cannot be read.
 * @param path the plan file
 */
export const readPlanFile = (path: string): string | null => candidateOf(path)?.text ?? null;

/**
 * The stamp of the current plan among a ticket's downloaded files, with the pull requests its `## What the blockers found` section names, or null when the current plan holds no stamp.
 * @param files the ticket's downloaded files
 * @param plan the pattern a plan file's title matches, or null when this machine names no plan
 */
export function plannedAgainstIn(files: readonly string[], plan: string | null): PlannedAgainst | null {
  const current = plan === null ? null : currentPlanOf(files, plan);
  const text = current === null ? null : readPlanFile(current);
  return text === null ? null : plannedAgainstOf(text);
}

function plannedAgainstOf(text: string): PlannedAgainst | null {
  const stamp = parseStamp(text);
  return stamp === null ? null : { ...stamp, named: urlsNamedIn(text) };
}

const plainFilesIn = (folder: string): string[] => entriesIn(folder).filter((each) => each.isFile()).map(({ name }) => join(folder, name));

/** Whether the plan file at `path` carries the board's stamp. */
const isStamped = (path: string): boolean => parseStamp(readPlanFile(path) ?? "") !== null;

const madeFolder = (folder: string): void => void mkdirSync(folder, { recursive: true });

/**
 * The plan files the tracker holds for a ticket, downloaded to a folder of their own so a plan's name never reaches the ticket's brief, less the plans the current one supersedes, which are moved to `previous-plan/`
 * (`settlePlanFolder`). None when this machine names no plan. Throws when the tracker refuses the download, which is the failure a run's plan reports as its own (A11-125).
 * @param context the pool's context
 * @param ticket the ticket whose plan files are downloaded
 */
export async function planFiles(context: PoolContext, ticket: Ticket): Promise<readonly string[]> {
  const { kept } = await downloadPlanFolder(context, ticket);
  return kept;
}

/**
 * {@link planFiles}, with the superseded plans the tracker still holds as well, where they are now.
 * @param context the pool's context
 * @param ticket the ticket whose plan files are downloaded
 */
export async function downloadPlanFolder(context: PoolContext, ticket: Ticket): Promise<SettledPlanFolder> {
  const { settings, source } = context;
  if (settings.plan === null) return { kept: [], superseded: [] };
  const directory = ticketDirectory(settings, ticket.key);
  madeFolder(join(directory, "paths"));
  const moves = claimPlanFolder(directory);
  const returned = await source.download(ticket, join(directory, "paths"));
  return settlePlanFolder({ directory, returned, plan: settings.plan, moves });
}

/**
 * Move out of the plan folder the plan files that are superseded and the files the tracker no longer holds (`sortedPlanFolder`), each into `previous-plan/` under its title. Nothing moves when `returned` holds no current plan,
 * or `moves` says no: the tracker leaves out a file its storage refuses, and the copy on disk must not be lost for that. For the same reason a plan on disk stamped later than the one returned stays, and is the current one.
 * @param folder the ticket's folder, the files just put in its `paths/`, the pattern a plan file's title matches, and what may move
 */
export function settlePlanFolder(folder: PlanFolder): SettledPlanFolder {
  const { directory, returned, plan, drops, moves = () => true } = folder;
  const onDisk = plainFilesIn(join(directory, "paths"));
  const there = returned.filter((file) => onDisk.some((found) => basename(found) === basename(file)));
  const given = currentPlanOf(there, plan);
  if (given === null) return { kept: there, superseded: [] };
  const current = (isStamped(given) ? currentPlanOf(onDisk, plan) : null) ?? given;
  const { kept, superseded, dropped } = sortedPlanFolder({ there, onDisk, current, plan, drops });
  if (!moves()) return { kept, superseded };
  movedAway(directory, dropped);
  return { kept, superseded: movedAway(directory, superseded) };
}

/** `files` moved into the `previous-plan` folder of the ticket's folder `directory` under their titles, each over a file already there; returns where they are now. */
function movedAway(directory: string, files: readonly string[]): string[] {
  const folder = join(directory, PREVIOUS_PLAN_DIR);
  if (files.length > 0) madeFolder(folder);
  return files.map((file) => renamedInto(folder, file));
}

/** `file` renamed into `folder` under its title; returns where it is now. */
function renamedInto(folder: string, file: string): string {
  const to = join(folder, titleOfDownload(file));
  renameSync(file, to);
  return to;
}
