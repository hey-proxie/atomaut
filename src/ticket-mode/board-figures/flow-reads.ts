// @ts-check
/**
 * What the figures of "How work flows" are read from (HEY-497). Each part is read in the background when it is due and kept, so the minute's send waits for none of them and a new figure appears one minute later.
 * A part that fails costs only itself, and is logged once until it works again. Nothing here asks the code host or the tracker.
 */
import { readClaudeLimits } from "../claude-limits/reading.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { keptAnswer } from "../retro-figures/kept-answers.ts";
import { DEFAULT_DAYS } from "../retro-figures/reach.ts";
import { DAY_MS } from "../retro-figures/record.ts";
import { reviewLimitsReaderOf } from "../review-limits/board-reader.ts";
import { reviewedRepositoriesOf, warmOrigins } from "../reviewer-port/reviewer-port/clone-repositories.ts";
import { skillWeekOffThread } from "../skill-cost/weekly/week-off-thread.ts";
import { deployOf } from "./deploy-time.ts";
import type { Due, FlowKept, FlowPart, FlowReads, PartRead } from "./flow-figures.types.ts";
import { ownAnswerOffThread } from "./stages-off-thread.ts";

/** How often the stage times and the skill cost are worked out, and Codex's limits read. */
const STAGES_EVERY_MS = 60 * 60_000;
const SKILLS_EVERY_MS = 60 * 60_000;
const LIMITS_EVERY_MS = 5 * 60_000;

const KEPT = new WeakMap<PoolContext, FlowKept>();

/** The reads under way of every board: nothing waits for one but {@link allFlowReadsSettled} and {@link flowReadsSettled}. */
const everyUnderWay = new Set<Promise<void>>();

/** What is kept for the board of `context` now; each part that is due is then read again, which this does not wait for. The deploy is that of the code at `toolRoot`, the running code's when none is given. */
export function flowReadsOf(context: PoolContext, toolRoot?: string): FlowReads {
  const kept = keptFor(context);
  const { own, repositories, limits, claude, deploy, skills } = kept;
  const reads = { own, repositories, limits, claude, skills, deploy: deploy?.found ?? null, github: keptAnswer(context.settings.stateDir), now: context.now() };
  refreshDue(context, kept, toolRoot);
  return reads;
}

/** Resolves once every read under way for the board of `context` has ended. */
export async function flowReadsSettled(context: PoolContext): Promise<void> {
  await Promise.all(keptFor(context).underWay);
}

/** Resolves once no board has a read under way, one begun during the wait included (HEY-531): for a test, which must not remove a board's state folder, or let the next test start, while one still runs. */
export async function allFlowReadsSettled(): Promise<void> {
  while (everyUnderWay.size > 0) await Promise.all(everyUnderWay);
}

function keptFor(context: PoolContext): FlowKept {
  const kept = KEPT.get(context) ?? { own: null, repositories: [], limits: null, claude: null, deploy: null, measuredSessions: new Map(), begun: new Map(), failing: new Set(), underWay: new Set() };
  KEPT.set(context, kept);
  return kept;
}

function refreshDue(context: PoolContext, kept: FlowKept, toolRoot: string | undefined): void {
  if (isDue(context, kept, { part: "the stage times", every: STAGES_EVERY_MS })) inBackground(kept, "the stage times", () => readStages(context, kept));
  if (isDue(context, kept, { part: "Codex's limits", every: LIMITS_EVERY_MS })) inBackground(kept, "Codex's limits", () => readLimits(context, kept));
  if (isDue(context, kept, { part: "the skill cost", every: SKILLS_EVERY_MS })) inBackground(kept, "the skill cost", () => readSkills(context, kept));
  inBackground(kept, "Claude's limits", () => readClaude(context, kept));
  if (kept.deploy === null) inBackground(kept, "the deploy time", () => readDeploy(kept, toolRoot));
}

/** Whether `part` was last begun `every` ms ago or more on the clock of `context`, or never, by what `begun` notes; a part that is due is noted as begun now. */
function isDue(context: PoolContext, { begun }: FlowKept, { part, every }: Due): boolean {
  const now = context.now();
  if (now - (begun.get(part) ?? -Infinity) < every) return false;
  begun.set(part, now);
  return true;
}

function inBackground(kept: FlowKept, part: FlowPart, read: PartRead): void {
  const done = attemptPart(kept, part, read);
  kept.underWay.add(done);
  everyUnderWay.add(done);
  void done.finally(() => {
    kept.underWay.delete(done);
    everyUnderWay.delete(done);
  });
}

async function attemptPart({ failing }: FlowKept, part: FlowPart, read: PartRead): Promise<void> {
  try {
    await read();
    failing.delete(part);
  } catch (error) {
    if (!failing.has(part)) log(`monitoring: ${part} could not be read for the board's figures: ${messageOf(error).split("\n", 1)[0]}`);
    failing.add(part);
  }
}

/** Puts into `kept` the retro's figures of the last {@link DEFAULT_DAYS} days from the own files of the board of `context`, with the repositories it names. */
async function readStages(context: PoolContext, kept: FlowKept): Promise<void> {
  const repositories = await namedRepositories(context);
  const until = context.now();
  const own = await ownAnswerOffThread({ stateDir: context.settings.stateDir, repositories, period: { since: until - DEFAULT_DAYS * DAY_MS, until } });
  Object.assign(kept, { repositories, own });
}

/** Puts into `kept` what each skill cost the ticket sessions of the last {@link DEFAULT_DAYS} days, on the clock `now`, whose transcripts are under `transcripts`; a file that could not be read is said once. */
async function readSkills({ now, transcripts }: PoolContext, kept: FlowKept): Promise<void> {
  const until = now();
  const week = await skillWeekOffThread({ root: transcripts, since: until - DEFAULT_DAYS * DAY_MS, kept: kept.measuredSessions });
  Object.assign(kept, { skills: { until, rows: week.skills }, measuredSessions: week.kept });
  if (week.unread.length > 0) log(`monitoring: ${week.unread.length} ticket transcripts could not be read for the skill cost; the first: ${week.unread[0]}`);
}

/** The repositories the reviewers' passes read of the clones of `settings`, their origins read by `deps`, or none when the reviewer gate does not load: work then keeps the names the board's records give it. */
async function namedRepositories({ settings, deps }: PoolContext): Promise<readonly string[]> {
  try {
    return reviewedRepositoriesOf(settings.clones, await warmOrigins(settings.clones, deps.originRun));
  } catch (error) {
    void error;
    return [];
  }
}

/** Puts into `kept` Codex's limits, on a board whose `settings` name a reviewer that runs on Codex; no other board has any. */
async function readLimits({ settings }: PoolContext, kept: FlowKept): Promise<void> {
  const limits = await reviewLimitsReaderOf(settings.providers.blocks.reviewer)?.() ?? null;
  Object.assign(kept, { limits });
}

/** Puts into `kept` Claude's allowance as the live runs that the `store` holds, under the state folder of the `settings`, last said it. Read for every send: the files are small, and `check_in` reads them each time it is asked. */
async function readClaude({ store, settings }: PoolContext, kept: FlowKept): Promise<void> {
  try {
    Object.assign(kept, { claude: await readClaudeLimits(store.get(), settings) });
  } catch (error) {
    Object.assign(kept, { claude: null });
    throw error;
  }
}

/** Puts into `kept` what the deploy of the release at `toolRoot` is. */
async function readDeploy(kept: FlowKept, toolRoot: string | undefined): Promise<void> {
  const found = await deployOf(toolRoot);
  Object.assign(kept, { deploy: { found } });
}
