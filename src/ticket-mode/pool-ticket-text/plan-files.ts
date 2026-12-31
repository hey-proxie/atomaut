/**
 * Reads and moves the plan files a ticket holds, for the board: the text of the current one, the stamp of the plan a run was written against, and the plan files the tracker holds for it. NOTHING HERE WAITS ON THE DISK ON THE BOARD'S
 * THREAD (HEY-631): a busy disk held it for 7 s in one synchronous read. Files are read one after another, in a call: node reads files on four threads, and many reads at once from a stalled disk would hold up every other one.
 */
import type { Dirent } from "node:fs";
import { mkdir, readdir, readFile, rename, stat } from "node:fs/promises";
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
import { claimPlanFolder, inPlanFolder, moveInPlanFolder, sortedPlanFolder } from "./plan-folder.ts";
import type { FolderMove, FolderMoves, PlanFolder, SettledPlanFolder } from "./plan-folder.types.ts";

/**
 * The error for a plan file that cannot be read, which names it.
 * @param path the plan file
 * @param error what the read threw
 */
export const planFileUnreadable = (path: string, error: unknown): Error => new Error(`its plan file ${basename(path)} could not be read (${messageOf(error)})`, { cause: error });

/**
 * The error for a plan folder that cannot be listed.
 * @param error what the listing threw
 */
export const planFolderUnreadable = (error: unknown): Error => new Error(`its plan folder could not be read (${messageOf(error)})`, { cause: error });

/**
 * The plan's text for step `step` of ticket `key`, read from the plan files `planFiles` downloaded for it, or null when this machine names no plan, no plan file is there, or none has a section for
 * that step (A11-175). Reads the folder and downloads nothing: a reviewer is briefed without a round trip to the tracker, and a plan the run was queued with is there. A plan file that cannot be read
 * has no plan to quote: the reviewer is told so.
 * @param context the pool's context
 * @param key the ticket's key
 * @param step the number of the step
 */
export async function planStepSection(context: PoolContext, key: string, step: number): Promise<string | null> {
  try {
    const text = await readCurrentPlanText(context, key);
    return text === null ? null : stepSectionText(text, step);
  } catch {
    return null;
  }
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
export async function planDecisions(context: PoolContext, key: string): Promise<string | null> {
  try {
    const text = await readCurrentPlanText(context, key);
    return text === null ? null : planDecisionsOf(text);
  } catch (error) {
    log(`${key}: ${messageOf(error)}, so its reviewer is told the plan's decisions are unknown`);
    return planUnreadableWords(messageOf(error));
  }
}

/**
 * The text of the current plan ({@link readCurrentPlan}) among the files `planFiles` downloaded for ticket `key`, or null when this machine names no plan, no plan folder is there, or no file in it is a plan within its size. Reads
 * the folder and downloads nothing. REJECTS, naming the file, when a plan file or the folder cannot be read: a plan the board cannot read is not a ticket with no plan, and a caller that must not mistake the two lets it through.
 * @param context the pool's context
 * @param key the ticket's key
 */
export async function readCurrentPlanText(context: PoolContext, key: string): Promise<string | null> {
  const { settings } = context;
  if (settings.plan === null) return null;
  const directory = ticketDirectory(settings, key);
  const { plan } = settings;
  const current = await inPlanFolder(directory, () => currentPlanIn(join(directory, "paths"), plan));
  return current?.text ?? null;
}

/** The current plan among the files of `folder`, matched by the pattern `plan`, or null when there is none or no folder. */
async function currentPlanIn(folder: string, plan: string): Promise<PlanCandidate | null> {
  const names = await planNamesIn(folder);
  return readCurrentPlan((names ?? []).map((name) => join(folder, name)), plan);
}

async function planNamesIn(directory: string): Promise<string[] | null> {
  try {
    const entries = await entriesIn(directory);
    return entries.map(({ name }) => name);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw planFolderUnreadable(error);
  }
}

const entriesIn = (directory: string): Promise<Dirent[]> => readdir(directory, { withFileTypes: true });

/**
 * The current plan among `files`, read once: of those whose title matches `plan` and that are within {@link PLAN_FILE_BYTES}, the one `latestPlanOf` picks. Null when none qualifies. REJECTS, naming the file, when a candidate
 * cannot be read: the board then cannot know which is current.
 * @param files the paths of the files to pick from
 * @param plan the pattern a plan file's title matches
 */
export async function readCurrentPlan(files: readonly string[], plan: string): Promise<PlanCandidate | null> {
  const candidates: PlanCandidate[] = [];
  const named = files.filter((each) => isPlanFile(each, plan));
  for (const file of named) {
    const candidate = await candidateOf(file);
    if (candidate !== null) candidates.push(candidate);
  }
  const current = latestPlanOf(candidates);
  return candidates.find(({ path }) => path === current) ?? null;
}

async function candidateOf(path: string): Promise<PlanCandidate | null> {
  try {
    const { size, mtimeMs } = await stat(path);
    return size > PLAN_FILE_BYTES ? null : { path, text: await readFile(path, "utf8"), writtenAt: mtimeMs };
  } catch (error) {
    throw planFileUnreadable(path, error);
  }
}

/**
 * The stamp of the current plan among a ticket's downloaded files, with the pull requests its `## What the blockers found` section names, or null when the current plan holds no stamp.
 * @param files the ticket's downloaded files
 * @param plan the pattern a plan file's title matches, or null when this machine names no plan
 */
export async function plannedAgainstIn(files: readonly string[], plan: string | null): Promise<PlannedAgainst | null> {
  const current = plan === null ? null : await readCurrentPlan(files, plan);
  return current === null ? null : plannedAgainstOf(current.text);
}

/**
 * The stamp a plan's text holds, with the pull requests it names, or null when it holds none. PURE.
 * @param text the plan's text
 */
export function plannedAgainstOf(text: string): PlannedAgainst | null {
  const stamp = parseStamp(text);
  return stamp === null ? null : { ...stamp, named: urlsNamedIn(text) };
}

const madeFolder = async (folder: string): Promise<void> => void (await mkdir(folder, { recursive: true }));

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
  await madeFolder(join(directory, "paths"));
  const moves = await claimPlanFolder(directory);
  const returned = await source.download(ticket, join(directory, "paths"));
  return settlePlanFolder({ directory, returned, plan: settings.plan, moves });
}

/**
 * Move out of the plan folder the plan files that are superseded and the files the tracker no longer holds (`sortedPlanFolder`), each into `previous-plan/` under its title. Nothing moves when `returned` holds no current plan,
 * and no file once `moves` says no, which is asked before each one: the tracker leaves out a file its storage refuses, and the copy on disk must not be lost for that. For the same reason a plan on disk stamped later than the one returned stays, and is the current one.
 * @param folder the ticket's folder, the files just put in its `paths/`, the pattern a plan file's title matches, and what may move
 */
export function settlePlanFolder(folder: PlanFolder): Promise<SettledPlanFolder> {
  return inPlanFolder(folder.directory, () => settleInTurn(folder));
}

/** {@link settlePlanFolder} of `folder`, during its turn. */
async function settleInTurn(folder: PlanFolder): Promise<SettledPlanFolder> {
  const { directory, returned, plan, drops, moves = () => true } = folder;
  const onDisk = await plainFilesIn(join(directory, "paths"));
  const there = returned.filter((file) => onDisk.some((found) => basename(found) === basename(file)));
  const given = await readCurrentPlan(there, plan);
  if (given === null) return { kept: there, superseded: [] };
  const newest = parseStamp(given.text) === null ? null : await readCurrentPlan(onDisk, plan);
  const { kept, superseded, dropped } = sortedPlanFolder({ there, onDisk, current: (newest ?? given).path, plan, drops });
  if (!moves()) return { kept, superseded };
  await movedAway({ directory, moves }, dropped);
  return { kept, superseded: await movedAway({ directory, moves }, superseded) };
}

async function plainFilesIn(folder: string): Promise<string[]> {
  const entries = await entriesIn(folder);
  return entries.filter((each) => each.isFile()).map(({ name }) => join(folder, name));
}

/** `files` moved into the `previous-plan` folder of the ticket's folder `directory`, while `moves` says they may, under their titles, each over a file already there; returns where they are now. */
async function movedAway({ directory, moves }: FolderMoves, files: readonly string[]): Promise<string[]> {
  if (files.length > 0) await madeFolder(join(directory, PREVIOUS_PLAN_DIR));
  const places: string[] = [];
  for (const file of files) places.push(await movedUnlessClaimed({ directory, moves, file }));
  return places;
}

/** `file` renamed into the `previous-plan` folder of the ticket's folder `directory` under its title, unless `moves` says the folder was claimed again; returns where it is now. */
async function movedUnlessClaimed({ directory, moves, file }: FolderMove): Promise<string> {
  if (!moves()) return file;
  const to = join(directory, PREVIOUS_PLAN_DIR, titleOfDownload(file));
  await moveInPlanFolder(directory, () => rename(file, to));
  return to;
}
