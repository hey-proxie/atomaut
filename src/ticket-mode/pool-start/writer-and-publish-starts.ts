/**
 * Starting the board's own runs that file no ticket of a plan: the new-ticket writer and After-merge check runs, and the publish run that opens pull requests.
 */
import { type PublishRun, type WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import { markPublishRunning, markPublishStarting } from "../queue/queue-transitions.ts";
import { recordPublishPin } from "../queue/queue-pins.ts";
import { markWriterRunning, markWriterStarting, recordWriterPin, writerFailed, writerOf } from "../queue-store/queue.ts";
import { isCheckRun, VERIFIER_EFFORT, VERIFIER_MODEL } from "../after-merge/verify.ts";
import { checkRunBrief } from "../pool-tracker/pool-check-runs.ts";
import { closeWorkspaceLater } from "../pool/pool-close.ts";
import { clearRunDirectory, writeBoardRunFiles } from "../pool-prepare/pool-prepare.ts";
import { messageOf, publishPlace, update, writerPlace } from "../pool/pool-state.ts";
import { toolPinOf } from "../pool-prepare/pool-pin.ts";
import { recordPublishFailure, retryPublishOnce, retryWriterOnce } from "../pool-tracker/pool-board-runs.ts";
import { BRIEF_FILE, firstPrompt, PLANNING_DENY, PUBLISH_FILE, PUBLISHED_FILE, WRITER_FILE, workerFlags, writerBriefText, writerPrompt, writerTools } from "../worker-files/worker-files.ts";
import { trackerWritingOf } from "../../plugins/registry.ts";
import { pickTeamOf } from "../ticket-picking/pick-scope.ts";
import { type TicketWriterMode } from "../queue/writer-modes.ts";
import { TICKET_ENV } from "../worktree-command.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";
import { type Ticket, type TicketSource, type TrackerWriting } from "../ticket-source/source.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { join } from "node:path";
import { rmSync, writeFileSync } from "node:fs";
import { settleStart } from "./start-dialogs.ts";
import { startAgent } from "./agent-pane-start.ts";

type WriterTexts = Readonly<{ ctx: PoolContext; queued: WriterRun; writer: PoolContext["settings"]["writer"]; checkRun: boolean; place: ReturnType<typeof writerPlace>; writing: TrackerWriting | null; boardFiles: boolean; grilled: Ticket | undefined }>;

/**
 * Start the queued new-ticket or check run `queued`: its brief (with its mode), its mark, which lets the run read the tracker and file the one ticket it creates (A11-135), and its settings, then its agent,
 * on the model and effort it was queued with (the writer's, when it has none of its own: a run queued before the choice was stamped). A run stopped
 * while it starts is closed, as a ticket run stopped while it starts is. A start that fails ends the run failed, saying why, and is queued again once (A11-494) when it was still starting: a run a person stopped or a
 * drain ended meanwhile has had its last word, and one whose agent is already open must not get a second. A verifier run and a migration pass file no ticket, so they need no `tickets.writer`: they run on the verifier's model and effort, and may read the tracker and nothing else.
 * @param ctx the pool
 * @param queued the queued run to start
 */
export async function startWriter(ctx: PoolContext, queued: WriterRun): Promise<void> {
  const { now } = ctx;
  update(ctx, (queue) => recordWriterPin(markWriterStarting(queue, queued.id, now()), queued.id, toolPinOf(ctx)));
  await startWriterRun(ctx, queued);
}

async function startWriterRun(ctx: PoolContext, queued: WriterRun): Promise<void> {
  try {
    await openWriterRun(ctx, queued);
  } catch (err) {
    failWriterStart(ctx, queued.id, err);
  }
}

async function openWriterRun(ctx: PoolContext, queued: WriterRun): Promise<void> {
  const checkRun = isCheckRun(queued.mode);
  if (ctx.settings.writer === null && !checkRun) throw new Error("this machine names no tickets.writer");
  const { place, tail } = await writeWriterFiles(ctx, { queued, writer: ctx.settings.writer, checkRun });
  const opened = await startAgent(ctx, place, { env: checkRun ? checkRunEnv(ctx) : {}, tail, what: checkRun ? "the After-merge check run" : "the new-ticket run" });
  await markWriterOpened({ ctx, queued, place, opened });
}

async function markWriterOpened({ ctx, queued, place, opened }: Readonly<{ ctx: PoolContext; queued: WriterRun; place: RunPlace; opened: Readonly<{ workspace: string; pane: string }> }>): Promise<void> {
  if (writerOf(ctx.store.get(), queued.id)?.phase !== "starting") {
    closeWorkspaceLater(ctx, opened.workspace);
    return;
  }
  update(ctx, (queue) => markWriterRunning(queue, queued.id, { workspace: opened.workspace, pane: opened.pane }));
  await settleStart(ctx, place);
}

/**
 * Write the brief, the mark and the settings of a new-ticket or check run, and say where it runs and with what tail. A Grill run's ticket is read as it is now: its brief is the grill of that text, and the run may file nothing.
 * @param ctx the pool
 * @param given the run to write for, with its writer and whether it is a check run
 * @param given.queued the queued run
 * @param given.writer the writer settings of this machine
 * @param given.checkRun whether the run is an After-merge check run
 */
async function writeWriterFiles(ctx: PoolContext, { queued, writer, checkRun }: { queued: WriterRun; writer: PoolContext["settings"]["writer"]; checkRun: boolean }): Promise<{ place: ReturnType<typeof writerPlace>; tail: string[] }> {
  const model = checkRun ? VERIFIER_MODEL : queued.model ?? writer!.model;
  const effort = checkRun ? VERIFIER_EFFORT : queued.effort ?? writer!.effort;
  const place = writerPlace(ctx, queued);
  const writing = checkRun ? null : trackerWritingOf(ctx.settings.providers);
  const boardFiles = ctx.source.runFiling !== undefined;
  const grilled = queued.ticket === undefined ? undefined : await readGrilled(ctx.source, queued.ticket);
  writeWriterTexts({ ctx, queued, writer, checkRun, place, writing, boardFiles, grilled });
  writeBoardRunFiles(ctx, place, { deny: [...ctx.settings.deny, ...PLANNING_DENY], readDirs: Object.values(ctx.settings.clones), model, writer: writing });
  return { place, tail: [writerPrompt(place.dir, queued.mode), ...workerFlags({ name: `${checkRun ? queued.mode : "writer"}-${queued.id}`, model, effort, addDirs: [place.dir], hostFile: ctx.hostFile })] };
}

function writeWriterTexts({ ctx, queued, writer, checkRun, place, writing, boardFiles, grilled }: WriterTexts): void {
  clearRunDirectory(ctx, place.folder, place.dir);
  const brief = checkRun ? checkRunBrief(ctx, queued, place.dir) : writerBriefText({ run: writer!.run, request: queued.request, mode: queued.mode as TicketWriterMode, placement: queued.placement, form: queued.form, clones: ctx.settings.clones,
    dir: place.dir, team: queued.team ?? null, pickTeam: pickTeamOf(ctx.settings.pick), writing: writing!, boardFiles, ...(grilled === undefined ? {} : { ticket: grilled }) });
  writeFileSync(join(place.dir, BRIEF_FILE), brief);
  writeFileSync(join(place.dir, WRITER_FILE), `${JSON.stringify({ mode: queued.mode, tools: grilled === undefined && !boardFiles && writing !== null ? writerTools(writing) : [] })}\n`);
}

/** The variables a check run's shell carries: the host file of the board `ctx` belongs to, so `ticket:card` there reads this board's queue whatever the shell's profile names (HEY-15). PURE. */
const checkRunEnv = (ctx: PoolContext): Record<string, string> => (ctx.hostFile === undefined ? {} : { [TICKET_ENV.host]: ctx.hostFile });

/** The new-ticket run `id` of the pool `ctx` failed to start on `err`: it ends failed, saying why, and is queued again once when it was still starting (A11-494). */
function failWriterStart(ctx: PoolContext, id: string, err: unknown): void {
  const starting = writerOf(ctx.store.get(), id)?.phase === "starting";
  update(ctx, (queue) => writerFailed(queue, id, { failure: messageOf(err).split("\n")[0], now: ctx.now() }));
  if (starting) retryWriterOnce(ctx, id, null);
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
 * @param ctx the pool
 */
export async function startPublish(ctx: PoolContext): Promise<void> {
  const { now, store } = ctx;
  const queued = store.get().publish;
  if (queued === undefined) return;
  update(ctx, (queue) => recordPublishPin(markPublishStarting(queue, now()), toolPinOf(ctx)));
  await startPublishRun(ctx, queued);
}

async function startPublishRun(ctx: PoolContext, queued: PublishRun): Promise<void> {
  try {
    await openPublishRun(ctx, queued);
  } catch (err) {
    failPublishStart(ctx, err);
  }
}

async function openPublishRun(ctx: PoolContext, queued: PublishRun): Promise<void> {
  const { place, tail } = writePublishRun(ctx, queued);
  const { workspace, pane } = await startAgent(ctx, place, { env: {}, tail, what: "the publish run" });
  update(ctx, (queue) => markPublishRunning(queue, workspace, pane));
  await settleStart(ctx, place);
}

function writePublishRun(ctx: PoolContext, queued: PublishRun): Readonly<{ place: RunPlace; tail: string[] }> {
  const { publisher, settings } = ctx;
  if (publisher === undefined || settings.publish === null) throw new Error("this machine names no tickets.publish");
  const place = publishPlace(ctx, queued);
  const { model, effort } = publisher.agent();
  clearRunDirectory(ctx, place.folder, place.dir);
  rmSync(join(place.dir, PUBLISHED_FILE), { force: true });
  writeFileSync(join(place.dir, BRIEF_FILE), publisher.briefText({ dir: place.dir, prs: queued.prs, run: settings.publish.run }));
  writeFileSync(join(place.dir, PUBLISH_FILE), `${JSON.stringify({ connectors: publisher.connectors() })}\n`);
  writeBoardRunFiles(ctx, place, { deny: settings.deny, readDirs: [], model });
  return { place, tail: [firstPrompt(place.dir), ...workerFlags({ name: `publish-${queued.id}`, model, effort, addDirs: [place.dir], hostFile: ctx.hostFile })] };
}

/** The publish run of the pool `ctx` failed to start on `err`: it ends failed, saying why, and is started again once when it was still starting (A11-494). */
function failPublishStart(ctx: PoolContext, err: unknown): void {
  const starting = ctx.store.get().publish?.phase === "starting";
  recordPublishFailure(ctx, messageOf(err).split("\n")[0]);
  if (starting) retryPublishOnce(ctx);
}
