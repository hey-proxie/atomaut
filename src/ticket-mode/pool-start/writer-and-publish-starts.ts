/**
 * Starting the board's own runs that file no ticket of a plan: the new-ticket writer and After-merge check runs, and the publish run that opens pull requests.
 */
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { trackerWritingOf } from "../../plugins/registry.ts";
import { isCheckRun, VERIFIER_EFFORT, VERIFIER_MODEL } from "../after-merge/verify.ts";
import { closeWorkspaceLater } from "../pool/pool-close.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { messageOf, publishPlace, update, writerPlace } from "../pool/pool-state.ts";
import { toolPinOf } from "../pool-prepare/pool-pin.ts";
import { clearRunDirectory, writeBoardRunFiles } from "../pool-prepare/pool-prepare.ts";
import { recordPublishFailure, retryPublishOnce, retryWriterOnce } from "../pool-tracker/pool-board-runs.ts";
import { checkRunBrief } from "../pool-tracker/pool-check-runs.ts";
import type { PublishRun, WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import { recordPublishPin } from "../queue/queue-pins.ts";
import { markPublishRunning, markPublishStarting } from "../queue/queue-transitions.ts";
import type { TicketWriterMode } from "../queue/writer-modes.types.ts";
import { markWriterRunning, markWriterStarting, recordWriterPin, writerFailed, writerOf } from "../queue-store/queue.ts";
import { pickTeamOf } from "../ticket-picking/pick-scope.ts";
import { BRIEF_FILE, firstPrompt, PLANNING_DENY, PUBLISH_FILE, PUBLISHED_FILE, workerFlags, WRITER_FILE, writerBriefText, writerPrompt, writerTools } from "../worker-files/worker-files.ts";
import { TICKET_ENV } from "../worktree-command.ts";
import { startAgent } from "./agent-pane-start.ts";
import { settleStart } from "./start-dialogs.ts";
import type { MarkWriterOpened, PublishLaunch, WriterFilesOptions, WriterLaunch, WriterTexts } from "./writer-and-publish-starts.types.ts";

/**
 * Start the queued new-ticket or check run `queued`: its brief (with its mode), its mark, which lets the run read the tracker and file the one ticket it creates (A11-135), and its settings, then its agent,
 * on the model and effort it was queued with (the writer's, when it has none of its own: a run queued before the choice was stamped). A run stopped
 * while it starts is closed, as a ticket run stopped while it starts is. A start that fails ends the run failed, saying why, and is queued again once (A11-494) when it was still starting: a run a person stopped or a
 * drain ended meanwhile has had its last word, and one whose agent is already open must not get a second. A verifier run and a migration pass file no ticket, so they need no `tickets.writer`: they run on the verifier's model and effort, and may read the tracker and nothing else.
 * @param context the pool
 * @param queued the queued run to start
 */
export async function startWriter(context: PoolContext, queued: WriterRun): Promise<void> {
  const { now } = context;
  update(context, (queue) => recordWriterPin(markWriterStarting(queue, queued.id, now()), queued.id, toolPinOf(context)));
  await startWriterRun(context, queued);
}

async function startWriterRun(context: PoolContext, queued: WriterRun): Promise<void> {
  try {
    await openWriterRun(context, queued);
  } catch (error) {
    failWriterStart(context, queued.id, error);
  }
}

async function openWriterRun(context: PoolContext, queued: WriterRun): Promise<void> {
  const checkRun = isCheckRun(queued.mode);
  if (!checkRun && context.settings.writer === null) throw new Error("this machine names no tickets.writer");
  const { place, tail } = await writeWriterFiles(context, { queued, writer: context.settings.writer, checkRun });
  const opened = await startAgent(context, place, { env: checkRun ? checkRunEnvironment(context) : {}, tail, what: checkRun ? "the After-merge check run" : "the new-ticket run" });
  await markWriterOpened({ ctx: context, queued, place, opened });
}

async function markWriterOpened({ ctx: context, queued, place, opened }: MarkWriterOpened): Promise<void> {
  if (writerOf(context.store.get(), queued.id)?.phase !== "starting") {
    closeWorkspaceLater(context, opened.workspace);
    return;
  }
  update(context, (queue) => markWriterRunning(queue, queued.id, { workspace: opened.workspace, pane: opened.pane }));
  await settleStart(context, place);
}

/**
 * Write the brief, the mark and the settings of a new-ticket or check run, and say where it runs and with what tail. A Grill run's ticket is read as it is now: its brief is the grill of that text, and the run may file nothing.
 * @param context the pool
 * @param given the run to write for, with its writer and whether it is a check run
 * @param given.queued the queued run
 * @param given.writer the writer settings of this machine
 * @param given.checkRun whether the run is an After-merge check run
 */
async function writeWriterFiles(context: PoolContext, { queued, writer, checkRun }: WriterFilesOptions): Promise<WriterLaunch> {
  const model = checkRun ? VERIFIER_MODEL : queued.model ?? writer!.model;
  const effort = checkRun ? VERIFIER_EFFORT : queued.effort ?? writer!.effort;
  const place = writerPlace(context, queued);
  const writing = checkRun ? null : trackerWritingOf(context.settings.providers);
  const isBoardFiles = context.source.runFiling !== undefined;
  const grilled = queued.ticket === undefined ? undefined : await readGrilled(context.source, queued.ticket);
  writeWriterTexts({ ctx: context, queued, writer, checkRun, place, writing, boardFiles: isBoardFiles, grilled });
  writeBoardRunFiles(context, place, { deny: [...context.settings.deny, ...PLANNING_DENY], readDirs: Object.values(context.settings.clones), model, writer: writing ?? undefined });
  return { place, tail: [writerPrompt(place.dir, queued.mode), ...workerFlags({ name: `${checkRun ? queued.mode : "writer"}-${queued.id}`, model, effort, addDirs: [place.dir], hostFile: context.hostFile })] };
}

function writeWriterTexts({ ctx: context, queued, writer, checkRun, place, writing, boardFiles, grilled }: WriterTexts): void {
  clearRunDirectory(context, place.folder, place.dir);
  const brief = checkRun ? checkRunBrief(context, queued, place.dir) : writerBriefText({ run: writer!.run, request: queued.request, mode: queued.mode as TicketWriterMode, placement: queued.placement, form: queued.form, clones: context.settings.clones,
    dir: place.dir, team: queued.team ?? undefined, pickTeam: pickTeamOf(context.settings.pick), writing: writing!, boardFiles, ...(grilled !== undefined && { ticket: grilled }) });
  writeFileSync(join(place.dir, BRIEF_FILE), brief);
  writeFileSync(join(place.dir, WRITER_FILE), `${JSON.stringify({ mode: queued.mode, tools: grilled === undefined && !boardFiles && writing !== null ? writerTools(writing) : [] })}\n`);
}

/** The variables a check run's shell carries: the host file of the board `context` belongs to, so `ticket:card` there reads this board's queue whatever the shell's profile names (HEY-15). PURE. */
const checkRunEnvironment = (context: PoolContext): Record<string, string> => (context.hostFile === undefined ? {} : { [TICKET_ENV.host]: context.hostFile });

/**
 * The new-ticket run `id` of the pool `context` failed to start on `error`: it ends failed, saying why, and is queued again once when it was still starting (A11-494).
 * @param context the pool
 * @param id the new-ticket run
 * @param error why its start failed
 */
function failWriterStart(context: PoolContext, id: string, error: unknown): void {
  const isStarting = writerOf(context.store.get(), id)?.phase === "starting";
  update(context, (queue) => writerFailed(queue, id, { failure: messageOf(error).split("\n", 1)[0], now: context.now() }));
  if (isStarting) retryWriterOnce(context, id, null);
}

/**
 * The ticket a Grill run grills, as the tracker has it now. Throws when the tracker has no such ticket: the run fails, and says so.
 * @param source the source whose tracker is read
 * @param key the ticket key to read
 */
async function readGrilled(source: Pick<TicketSource, "read">, key: string): Promise<Ticket> {
  const found = await source.read(key);
  if (found === null) throw new Error(`${key} is not in the tracker`);
  return found;
}

/**
 * Start the queued publish run: its brief, its mark for the hook naming the connectors only it may call, and its settings file, then its agent, on the publish model and effort. The brief, the
 * connectors and the agent are the enabled publisher plugin's (A11-161); the run's instruction is the host file's, which the reader validated. A start that fails ends it failed, saying why (started again once while it
 * was still starting, A11-494),
 * and its runs stay as they were.
 * @param context the pool
 */
export async function startPublish(context: PoolContext): Promise<void> {
  const { now, store } = context;
  const queued = store.get().publish;
  if (queued === undefined) return;
  update(context, (queue) => recordPublishPin(markPublishStarting(queue, now()), toolPinOf(context)));
  await startPublishRun(context, queued);
}

async function startPublishRun(context: PoolContext, queued: PublishRun): Promise<void> {
  try {
    await openPublishRun(context, queued);
  } catch (error) {
    failPublishStart(context, error);
  }
}

async function openPublishRun(context: PoolContext, queued: PublishRun): Promise<void> {
  const { place, tail } = writePublishRun(context, queued);
  const { workspace, pane } = await startAgent(context, place, { env: {}, tail, what: "the publish run" });
  update(context, (queue) => markPublishRunning(queue, workspace, pane));
  await settleStart(context, place);
}

function writePublishRun(context: PoolContext, queued: PublishRun): PublishLaunch {
  const { publisher, settings } = context;
  if (publisher === undefined || settings.publish === null) throw new Error("this machine names no tickets.publish");
  const place = publishPlace(context, queued);
  const { model, effort } = publisher.agent();
  clearRunDirectory(context, place.folder, place.dir);
  rmSync(join(place.dir, PUBLISHED_FILE), { force: true });
  writeFileSync(join(place.dir, BRIEF_FILE), publisher.briefText({ dir: place.dir, prs: queued.prs, run: settings.publish.run }));
  writeFileSync(join(place.dir, PUBLISH_FILE), `${JSON.stringify({ connectors: publisher.connectors() })}\n`);
  writeBoardRunFiles(context, place, { deny: settings.deny, readDirs: [], model });
  return { place, tail: [firstPrompt(place.dir), ...workerFlags({ name: `publish-${queued.id}`, model, effort, addDirs: [place.dir], hostFile: context.hostFile })] };
}

/**
 * The publish run of the pool `context` failed to start on `error`: it ends failed, saying why, and is started again once when it was still starting (A11-494).
 * @param context the pool
 * @param error why its start failed
 */
function failPublishStart(context: PoolContext, error: unknown): void {
  const isStarting = context.store.get().publish?.phase === "starting";
  recordPublishFailure(context, messageOf(error).split("\n", 1)[0]);
  if (isStarting) retryPublishOnce(context);
}
