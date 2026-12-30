/**
 * Starting the board's own runs that file no ticket of a plan: the new-ticket writer and After-merge check runs, and the publish run that opens pull requests.
 */
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { present } from "../../lib/present.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { trackerWritingOf } from "../../plugins/registry.ts";
import { isCheckRun, VERIFIER_EFFORT, VERIFIER_MODEL } from "../after-merge/verify/check-runs.ts";
import { closeWorkspaceLater } from "../pool/pool-close.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf, publishPlace, update, writerPlace } from "../pool/pool-state.ts";
import { toolPinOf } from "../pool-prepare/pool-pin.ts";
import { writeBoardRunFiles } from "../pool-prepare/pool-prepare/run-files.ts";
import { clearRunDirectory } from "../pool-prepare/pool-prepare/run-folder.ts";
import { recordPublishFailure, retryPublishOnce, retryWriterOnce } from "../pool-tracker/pool-board-runs.ts";
import { checkRunBrief } from "../pool-tracker/pool-check-runs.ts";
import type { PublishRun, WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import { recordPublishPin } from "../queue/queue-pins.ts";
import { markPublishRunning, markPublishStarting } from "../queue/queue-transitions.ts";
import type { TicketWriterMode } from "../queue/writer-modes.types.ts";
import { markWriterRunning, markWriterStarting, recordWriterPin, writerFailed, writerOf } from "../queue-store/queue.ts";
import { runEnvironmentOf } from "../run-environment/run-environment.ts";
import { withRunTemporaryMade } from "../run-environment/run-isolation.ts";
import { labelNamesSection } from "../run-filing/label-names.ts";
import { pickTeamOf } from "../ticket-picking/pick-scope.ts";
import { BRIEF_FILE, firstPrompt, PLANNING_DENY, PUBLISH_FILE, PUBLISHED_FILE, workerFlags, WRITER_FILE, writerBriefText, writerPrompt, writerTools } from "../worker-files/worker-files.ts";
import { TICKET_ENV } from "../worktree-command.ts";
import { startAgent } from "./agent-pane-start.ts";
import { settleStart } from "./start-dialogs.ts";
import type { MarkWriterOpened, PublishLaunch, WriterAgent, WriterFilesOptions, WriterFiling, WriterLaunch, WriterTexts } from "./writer-and-publish-starts.types.ts";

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
  const { place, model, launch } = writerLaunch(context, queued);
  await writeWriterFiles(context, { queued, place, model });
  const opened = await startAgent(context, place, { env: launch.env, tail: [writerPrompt(place.dir, queued.mode), ...launch.flags()], what: launch.what });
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
 * What the new-ticket or check run `run` starts with, on the board as it is now. Throws when this machine may no longer start it.
 * @param context the pool
 */
export function writerLaunch(context: PoolContext, run: WriterRun): WriterLaunch {
  const checkRun = isCheckRun(run.mode);
  const { model, effort } = checkRun ? { model: VERIFIER_MODEL, effort: VERIFIER_EFFORT } : writerAgentOf(context, run);
  const place = writerPlace(context, run);
  const flags = (session?: string) => workerFlags({ name: `${checkRun ? run.mode : "writer"}-${run.id}`, model, effort, addDirs: [place.dir], hostFile: context.hostFile, resume: session });
  return { place, model, launch: { ...kindOf(context, run.mode, place.name), flags } };
}

/**
 * What a run of `mode` is called in a failure, and the environment it starts with.
 * @param context the pool
 * @param mode the run's mode
 * @param name the run's name, which its private temporary directory takes
 */
function kindOf(context: PoolContext, mode: WriterRun["mode"], name: string): Pick<WriterLaunch["launch"], "env" | "what"> {
  if (mode === "here") return { env: hereRunEnvironment(context, name), what: "the check run for another ticket" };
  if (isCheckRun(mode)) return { env: checkRunEnvironment(context), what: "the After-merge check run" };
  return { env: {}, what: "the new-ticket run" };
}

/**
 * The model and effort of the new-ticket run `run`: those it was queued with, else the writer's. Throws when this machine names no writer.
 * @param context the pool
 * @param run the new-ticket run
 */
function writerAgentOf(context: PoolContext, run: WriterRun): WriterAgent {
  const { writer } = context.settings;
  if (writer === null) throw new Error("this machine names no tickets.writer");
  return { model: run.model ?? writer.model, effort: run.effort ?? writer.effort };
}

/**
 * Write the brief, the mark and the settings of a new-ticket or check run. A Grill run's ticket is read as it is now: its brief is the grill of that text, and the run may file nothing.
 * @param context the pool
 * @param given the run to write for, with where it runs and its model
 * @param given.queued the queued run
 * @param given.place where the run lives
 * @param given.model the model it runs on
 */
async function writeWriterFiles(context: PoolContext, { queued, place, model }: WriterFilesOptions): Promise<void> {
  const filing = isCheckRun(queued.mode) ? null : filingOf(context);
  const isBoardFiles = context.source.runFiling !== undefined;
  const grilled = queued.ticket === undefined ? undefined : await readGrilled(context.source, queued.ticket);
  const labels = filing !== null && isBoardFiles && grilled === undefined ? await labelSectionFor(context, queued) : "";
  writeWriterTexts({ ctx: context, queued, place, filing, boardFiles: isBoardFiles, grilled, labels });
  writeBoardRunFiles(context, place, { deny: [...context.settings.deny, ...PLANNING_DENY], readDirs: Object.values(context.settings.clones), model, writer: filing?.writing });
}

/**
 * What a new-ticket run files its tickets with: the writer's settings, which {@link writerLaunch} has just refused to start without, and the tracker writing it may do.
 * @param context the pool
 */
function filingOf(context: PoolContext): WriterFiling {
  const { writer, providers } = context.settings;
  return { writer: present(writer, "the writer settings the run was launched with"), writing: trackerWritingOf(providers) };
}

/**
 * The brief's section of the labels of the team the run `queued` files in.
 * @param context the pool
 * @param queued the queued run
 */
const labelSectionFor = (context: PoolContext, queued: WriterRun): Promise<string> =>
  labelNamesSection({ source: context.source, team: queued.team ?? undefined, parent: queued.form.parent, pickTeam: pickTeamOf(context.settings.pick), log });

function writeWriterTexts({ ctx: context, queued, place, filing, boardFiles, grilled, labels }: WriterTexts): void {
  clearRunDirectory(context, place.folder, place.dir);
  const brief = filing === null ? checkRunBrief(context, queued, place.dir) : `${writerBriefText({ run: filing.writer.run, request: queued.request, mode: queued.mode as TicketWriterMode, placement: queued.placement, form: queued.form, clones: context.settings.clones,
    dir: place.dir, team: queued.team ?? undefined, pickTeam: pickTeamOf(context.settings.pick), writing: filing.writing, boardFiles, ...(grilled !== undefined && { ticket: grilled }) })}${labels}`;
  writeFileSync(join(place.dir, BRIEF_FILE), brief);
  writeFileSync(join(place.dir, WRITER_FILE), `${JSON.stringify({ mode: queued.mode, tools: grilled === undefined && !boardFiles && filing !== null ? writerTools(filing.writing) : [] })}\n`);
}

/** The variables a check run's shell carries: the host file of the board `context` belongs to, so `ticket:card` there reads this board's queue whatever the shell's profile names (HEY-15). PURE. */
const checkRunEnvironment = (context: PoolContext): Record<string, string> => (context.hostFile === undefined ? {} : { [TICKET_ENV.host]: context.hostFile });

/**
 * The variables the shell of a `here` run carries (HEY-580): those of an ordinary worker run with no one ticket, its private `TMPDIR` made under the name `name` herdr lists it by, so the sweep keeps it while it runs.
 * @param context the pool
 * @param name the run's herdr name
 */
const hereRunEnvironment = (context: PoolContext, name: string): Record<string, string> => withRunTemporaryMade(context, runEnvironmentOf(context, { batch: name }), name);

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
  const { launch, ...written } = publishLaunch(context, queued);
  const { place } = written;
  writePublishRun(context, queued, written);
  const { workspace, pane } = await startAgent(context, place, { env: launch.env, tail: [firstPrompt(place.dir), ...launch.flags()], what: launch.what });
  update(context, (queue) => markPublishRunning(queue, workspace, pane));
  await settleStart(context, place);
}

/**
 * What the publish run `run` starts with, on the board as it is now. Throws when this machine may no longer start it.
 * @param context the pool
 */
export function publishLaunch(context: PoolContext, run: PublishRun): PublishLaunch {
  const { publisher, settings } = context;
  if (publisher === undefined || settings.publish === null) throw new Error("this machine names no tickets.publish");
  const place = publishPlace(context, run);
  const { model, effort } = publisher.agent();
  const flags = (session?: string) => workerFlags({ name: `publish-${run.id}`, model, effort, addDirs: [place.dir], hostFile: context.hostFile, resume: session });
  return { place, model, publisher, instruction: settings.publish.run, launch: { env: {}, what: "the publish run", flags } };
}

function writePublishRun(context: PoolContext, queued: PublishRun, { place, model, publisher, instruction }: Omit<PublishLaunch, "launch">): void {
  clearRunDirectory(context, place.folder, place.dir);
  rmSync(join(place.dir, PUBLISHED_FILE), { force: true });
  writeFileSync(join(place.dir, BRIEF_FILE), publisher.briefText({ dir: place.dir, prs: queued.prs, run: instruction }));
  writeFileSync(join(place.dir, PUBLISH_FILE), `${JSON.stringify({ connectors: publisher.connectors() })}\n`);
  writeBoardRunFiles(context, place, { deny: context.settings.deny, readDirs: [], model });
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
