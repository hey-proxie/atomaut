// @ts-check
/** The files a run is given beside its brief: its refusals, connectors, marks and gates, and the settings file in the folder its agent starts in. */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { PoolContext } from "../../pool/pool-context.types.ts";
import type { RunPlace } from "../../pool/pool-paths.types.ts";
import { isPlanning, runChoice } from "../../pool/pool-state.ts";
import { LOCAL_REVIEW_FILE } from "../../pull-opening/local-review-record.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { isCapPlanner } from "../../queue/rounds/queue-cap.ts";
import { searchRootsOf } from "../../wide-search/search-roots.ts";
import { CONNECTORS_FILE, DENY_FILE, OPENED_FILE, PLANNING_DENY, PR_REVIEW_FILE, PROTECTED_FILE, protectedPaths, READY_FILE, SEARCH_ROOTS_FILE, TALK_FILE, workerSettings } from "../../worker-files/worker-files.ts";
import type { BoardRunFilesGiven, RunFolders } from "../pool-prepare.types.ts";
import { writeCapMark, writeCycleMark, writeStandoffMarks } from "../round-marks.ts";
import { doesOpenPullRequests, isStandoffPlanner } from "./run-kinds.ts";

const SETTINGS_FILE = ".claude/settings.local.json";

/**
 * Beside a run's brief, its copy of this machine's refusals and its connectors, and in the folder its agent starts in, its settings file. Exported for a talk session whose pinned version folder was
 * pruned while the run was finished: its hooks must name a folder that exists (A11-169). A talk session has a person in its terminal, so its stop is not held to the escalation list (A11-257); no other run is.
 * @param context The pool context.
 * @param entry The run's queue entry.
 * @param given The run's agent folder and folder.
 * @param given.folder The run's agent folder.
 * @param given.dir The run's folder.
 */
export async function writeRunFiles(context: PoolContext, entry: Entry, given: RunFolders): Promise<void> {
  const { folder, dir: directory } = given;
  writeRefusalFiles(context, entry, directory);
  writeTalkMark(entry, directory);
  await writeStandoffMarks(context, entry, directory);
  writeCapMark(entry, directory);
  writeCycleMark(entry, directory);
  writeGateFiles(context, entry, directory);
  mkdirSync(join(folder, ".claude"), { recursive: true });
  const settingsText = JSON.stringify(workerSettings({ model: runChoice(context, entry).model, ticketDir: directory, readDirs: Object.values(context.settings.clones), hook: context.hook, plugins: context.settings.plugins }), null, 2);
  writeFileSync(join(folder, SETTINGS_FILE), `${settingsText}\n`);
}

function writeTalkMark(entry: Entry, directory: string): void {
  if (entry.talk === true) writeFileSync(join(directory, TALK_FILE), "\n");
  else rmSync(join(directory, TALK_FILE), { force: true });
}

function writeRefusalFiles(context: PoolContext, entry: Entry, directory: string): void {
  const { settings } = context;
  writeFileSync(join(directory, DENY_FILE), `${JSON.stringify(isPlanning(context, entry) || isStandoffPlanner(entry) || isCapPlanner(entry) ? [...settings.deny, ...PLANNING_DENY] : settings.deny)}\n`);
  writeFileSync(join(directory, CONNECTORS_FILE), `${JSON.stringify(settings.connectors)}\n`);
  writeFileSync(join(directory, PROTECTED_FILE), `${JSON.stringify(protectedPaths(settings.binDir))}\n`);
  writeFileSync(join(directory, SEARCH_ROOTS_FILE), `${JSON.stringify(searchRootsOf(settings))}\n`);
}

/**
 * The marks that let a run's pull requests through the gates. A ticket run on a machine with `tickets.drafts: false` may open its pull request ready, and mark
 * its own ready, in a round that answers feedback too (A11-358): A11-254's worker opened toolchain#60 in one, and the hook made it a draft. No planning run,
 * and no machine that keeps drafts, may. `pr:open` refuses a create until the reviewer ran on the local diff at the current commit, on a machine that turns
 * that review on (A11-440); only a worker's first start is briefed to run it (step 5b of `briefText`), so a feedback round is not held to it. The record of
 * the pull requests the run opened is the run's own, what the entry holds, which a round carries, and not an earlier run's (A11-358). The pre-PR review
 * skill is the gate's for a worker's pushes and a review run's, which push fixes; a planning run pushes nothing.
 * @param context The pool context.
 * @param entry The run's queue entry.
 * @param directory The run's folder.
 */
function writeGateFiles(context: PoolContext, entry: Entry, directory: string): void {
  const { settings } = context;
  if (!settings.drafts && doesOpenPullRequests(context, entry)) writeFileSync(join(directory, READY_FILE), "\n");
  else rmSync(join(directory, READY_FILE), { force: true });
  if (settings.localReview === true && entry.review === undefined && doesOpenPullRequests(context, entry)) writeFileSync(join(directory, LOCAL_REVIEW_FILE), "\n");
  else rmSync(join(directory, LOCAL_REVIEW_FILE), { force: true });
  if (entry.opened === undefined || entry.opened.length === 0) rmSync(join(directory, OPENED_FILE), { force: true });
  else writeFileSync(join(directory, OPENED_FILE), entry.opened.map((pull) => `${JSON.stringify(pull)}\n`).join(""));
  if (settings.prReview === null || isPlanning(context, entry)) {rmSync(join(directory, PR_REVIEW_FILE), { force: true });}
  else {writeFileSync(join(directory, PR_REVIEW_FILE), `${JSON.stringify(settings.prReview)}\n`);}
}

/**
 * The files a run the board starts for itself (a publish or a new-ticket run) is given beside its brief: its refusals, this machine's connectors, the
 * host's protected programs, and its settings file in the folder its agent starts in, which gives the worker the `readDirs`, `model` and `writer` it is passed. The caller writes its own mark first.
 * @param context The pool context.
 * @param place The run's place.
 * @param deny The deny rules.
 * @param deny.deny The deny rules the worker is given.
 * @param deny.readDirs The directories the worker may read.
 * @param deny.model The model the run starts with.
 * @param deny.writer The tracker writer, when the run may write to it.
 */
export function writeBoardRunFiles(context: PoolContext, place: RunPlace, { deny, readDirs, model, writer }: BoardRunFilesGiven): void {
  const { hook, settings } = context;
  writeFileSync(join(place.dir, DENY_FILE), `${JSON.stringify(deny)}\n`);
  writeFileSync(join(place.dir, CONNECTORS_FILE), `${JSON.stringify(settings.connectors)}\n`);
  writeFileSync(join(place.dir, PROTECTED_FILE), `${JSON.stringify(protectedPaths(settings.binDir))}\n`);
  writeFileSync(join(place.dir, SEARCH_ROOTS_FILE), `${JSON.stringify(searchRootsOf(settings))}\n`);
  mkdirSync(join(place.folder, ".claude"), { recursive: true });
  writeFileSync(join(place.folder, SETTINGS_FILE),
    `${JSON.stringify(workerSettings({ model, ticketDir: place.dir, readDirs, hook, plugins: settings.plugins, writer }), null, 2)}\n`);
}
