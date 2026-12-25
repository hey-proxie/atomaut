/**
 * Claude Code asks, before it resumes a large session, whether to resume from a summary (HEY-398). Nobody answers on an unattended run, so the board picks the summary itself, once for each menu: the run's log says
 * when it pressed. A menu it could not answer waits for a person, and never gets a fresh agent, which would lose the session the menu is about. It never picks "Don't ask again", a setting of the host's Claude Code.
 */
import { chooseFromBoard, PaneInputRefusal } from "../pane-screen/pool-pane-input.ts";
import { readSafetyPrompt, RESUME_SUMMARY } from "../pane-screen/safety-prompt.ts";
import { type PoolContext } from "../pool/pool-context.ts";
import { type RunPlace } from "../pool/pool-paths.ts";
import { log } from "../pool/pool-state.ts";
import { type Entry } from "../queue/queue-entries-and-outcomes.ts";
import { logOf } from "../queue/run-log.ts";
import { readScreen } from "./agent-pane.ts";

/** How long a press is given to take before the menu still being there counts against it. */
const PRESS_SETTLE_MS = 60_000;

/** How long after a press the menu still being there is that press's: later, it is a new menu. */
const SAME_MENU_MS = 10 * 60_000;

/** How long after a restart a run's pane is read for the menu, whatever its status: herdr may call a pane on it idle. */
export const MENU_WATCH_MS = 10 * 60_000;

/** What became of a menu: the board pressed and is waiting for it, or a person has to answer it. */
export type MenuAnswer = "pressed" | "lane";

/** The panes each pool reads for the menu, by run name, with the time it reads them to even when they show none. */
const watched = new WeakMap<PoolContext, Map<string, number>>();

const watchedBy = (ctx: PoolContext): Map<string, number> => {
  const held = watched.get(ctx) ?? new Map<string, number>();
  watched.set(ctx, held);
  return held;
};

/**
 * {@link answeredResumeMenu} over a fresh read of the pane of the run at `place`.
 * @param ctx The pool context.
 * @param entry The run's queue entry.
 * @param place The run's place.
 */
export const onResumeMenu = async (ctx: PoolContext, entry: Entry, place: RunPlace): Promise<boolean> => answeredResumeMenu(ctx, entry, { screen: await readScreen(ctx, place), name: place.name });

/**
 * Whether `screen`, the pane of the run of `entry` whose herdr name is `name`, shows the menu, which is then answered and the pane watched until it has gone. A talk run is left to the person at its terminal.
 * @param ctx The pool context.
 * @param entry The run's queue entry.
 * @param pane The pane's text, or null when it could not be read, and the run's herdr name.
 * @param pane.screen The pane's text.
 * @param pane.name The run's herdr name.
 */
export async function answeredResumeMenu(ctx: PoolContext, entry: Entry, { screen, name }: Readonly<{ screen: string | null; name: string }>): Promise<boolean> {
  if (entry.talk === true || readSafetyPrompt(screen)?.kind !== "resume-menu") return false;
  watchForResumeMenu(ctx, name);
  await answerResumeMenu(ctx, entry);
  return true;
}

/** Read the pane of the run `name` of the pool `ctx` for the menu on the passes to come, at least until `until`. */
export function watchForResumeMenu(ctx: PoolContext, name: string, until = 0): void {
  if (until === 0 || ctx.now() < until) watchedBy(ctx).set(name, Math.max(until, watchedBy(ctx).get(name) ?? 0));
}

export const watchesResumeMenu = (ctx: PoolContext, name: string): boolean => watchedBy(ctx).has(name);

/** The pane of the run `name` showed no menu: the pool `ctx` does not read it for one again once its watch time is over. */
export function noResumeMenu(ctx: PoolContext, name: string): void {
  if (ctx.now() >= (watchedBy(ctx).get(name) ?? 0)) watchedBy(ctx).delete(name);
}

/**
 * Answer the menu on the pane of the run of `entry`, read through `ctx`: pick the summary, unless the board already did for this menu. A press that is refused is tried again on the next call, and one that did not
 * work leaves the run to a person.
 */
export async function answerResumeMenu(ctx: PoolContext, entry: Entry): Promise<MenuAnswer> {
  if (pressing.get(ctx)?.has(entry.ticket.key) === true) return "pressed";
  const at = lastPress(ctx, entry);
  const age = at === undefined ? Number.POSITIVE_INFINITY : ctx.now() - at;
  if (age >= SAME_MENU_MS) return pressSummary(ctx, entry);
  return age < PRESS_SETTLE_MS ? "pressed" : "lane";
}

/** Press the summary on the pane of the run of `entry`, through `ctx`: a refusal leaves the run to a person, and says why. */
async function pressSummary(ctx: PoolContext, entry: Entry): Promise<MenuAnswer> {
  const busy = pressing.get(ctx) ?? new Set<string>();
  pressing.set(ctx, busy.add(entry.ticket.key));
  const answer = await chooseOrRefused(ctx, entry);
  busy.delete(entry.ticket.key);
  return answer;
}

async function chooseOrRefused(ctx: PoolContext, entry: Entry): Promise<MenuAnswer> {
  try {
    return await choose(ctx, entry);
  } catch (err) {
    return refusedPress(ctx, entry, err);
  }
}

async function choose(ctx: PoolContext, entry: Entry): Promise<MenuAnswer> {
  await chooseFromBoard(ctx, entry.ticket.key, RESUME_SUMMARY);
  return "pressed";
}

function refusedPress(ctx: PoolContext, entry: Entry, err: unknown): MenuAnswer {
  if (!(err instanceof PaneInputRefusal)) throw err;
  log(`${entry.batch ?? entry.ticket.key}: its resume menu could not be answered (${err.message})`);
  return "lane";
}

/** The runs each pool is pressing the menu of now: a quick look and a pass may both find it, and the second must not read the first's claim on the pane as a refusal. */
const pressing = new WeakMap<PoolContext, Set<string>>();

/** When the board last pressed the summary for the run of `entry`, or undefined when its log, read through `ctx`, holds no press. */
const lastPress = (ctx: PoolContext, entry: Entry): number | undefined =>
  logOf(ctx.store.get(), entry.ticket.key).findLast((event) => event.kind === "pane-input" && event.by === "board" && event.sent.startsWith(`choice "${RESUME_SUMMARY}`))?.at;

/** Whether the board answered the menu of the run of `entry` of the pool `ctx` at or after `since`. */
export const menuAnsweredSince = (ctx: PoolContext, entry: Entry, since: number): boolean => (lastPress(ctx, entry) ?? Number.NEGATIVE_INFINITY) >= since;
