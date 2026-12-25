/**
 * Claude Code asks, before it resumes a large session, whether to resume from a summary (HEY-398). Nobody answers on an unattended run, so the board picks the summary itself, once for each menu: the run's log says
 * when it pressed. A menu it could not answer waits for a person, and never gets a fresh agent, which would lose the session the menu is about. It never picks "Don't ask again", a setting of the host's Claude Code.
 */
import { chooseFromBoard, PaneInputRefusal } from "../pane-screen/pool-pane-input.ts";
import { readSafetyPrompt, RESUME_SUMMARY } from "../pane-screen/safety-prompt.ts";
import { type PoolContext } from "../pool/pool-context.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";
import { log } from "../pool/pool-state.ts";
import { type Entry } from "../queue/queue-entries-and-outcomes.ts";
import { logOf } from "../queue/run-log.ts";
import { readScreen } from "./agent-pane.ts";
import type { MenuAnswer, MenuPane } from "./resume-menu.types.ts";

/** How long a press is given to take before the menu still being there counts against it. */
const PRESS_SETTLE_MS = 60_000;

/** How long after a press the menu still being there is that press's: later, it is a new menu. */
const SAME_MENU_MS = 10 * 60_000;

/** How long after a restart a run's pane is read for the menu, whatever its status: herdr may call a pane on it idle. */
export const MENU_WATCH_MS = 10 * 60_000;

/** The panes each pool reads for the menu, by run name, with the time it reads them to even when they show none. */
const watched = new WeakMap<PoolContext, Map<string, number>>();

/** The runs each pool is pressing the menu of now: a quick look and a pass may both find it, and the second must not read the first's claim on the pane as a refusal. */
const pressing = new WeakMap<PoolContext, Set<string>>();

const watchedBy = (context: PoolContext): Map<string, number> => {
  const held = watched.get(context) ?? new Map<string, number>();
  watched.set(context, held);
  return held;
};

/**
 * {@link answeredResumeMenu} over a fresh read of the pane of the run at `place`.
 * @param context The pool context.
 * @param entry The run's queue entry.
 * @param place The run's place.
 */
// eslint-disable-next-line unicorn/consistent-boolean-name -- a function is named for what it does, and its question word is only for variables
export const onResumeMenu = async (context: PoolContext, entry: Entry, place: RunPlace): Promise<boolean> => answeredResumeMenu(context, entry, { screen: await readScreen(context, place), name: place.name });

/**
 * Whether `screen`, the pane of the run of `entry` whose herdr name is `name`, shows the menu, which is then answered and the pane watched until it has gone. A talk run is left to the person at its terminal.
 * @param context The pool context.
 * @param entry The run's queue entry.
 * @param pane The pane's text, or null when it could not be read, and the run's herdr name.
 * @param pane.screen The pane's text.
 * @param pane.name The run's herdr name.
 */
export async function answeredResumeMenu(context: PoolContext, entry: Entry, { screen, name }: MenuPane): Promise<boolean> {
  if (entry.talk === true || readSafetyPrompt(screen)?.kind !== "resume-menu") return false;
  watchForResumeMenu(context, name);
  await answerResumeMenu(context, entry);
  return true;
}

/** Read the pane of the run `name` of the pool `context` for the menu on the passes to come, at least until `until`. */
export function watchForResumeMenu(context: PoolContext, name: string, until = 0): void {
  if (until === 0 || context.now() < until) watchedBy(context).set(name, Math.max(until, watchedBy(context).get(name) ?? 0));
}

// eslint-disable-next-line unicorn/consistent-boolean-name -- a function is named for what it reports, and its question word is only for variables
export const watchesResumeMenu = (context: PoolContext, name: string): boolean => watchedBy(context).has(name);

/** The pane of the run `name` showed no menu: the pool `context` does not read it for one again once its watch time is over. */
export function noResumeMenu(context: PoolContext, name: string): void {
  if (context.now() >= (watchedBy(context).get(name) ?? 0)) watchedBy(context).delete(name);
}

/**
 * Answer the menu on the pane of the run of `entry`, read through `context`: pick the summary, unless the board already did for this menu. A press that is refused is tried again on the next call, and one that did not
 * work leaves the run to a person.
 */
export async function answerResumeMenu(context: PoolContext, entry: Entry): Promise<MenuAnswer> {
  if (pressing.get(context)?.has(entry.ticket.key) === true) return "pressed";
  const at = lastPress(context, entry);
  const age = at === undefined ? Infinity : context.now() - at;
  if (age >= SAME_MENU_MS) return pressSummary(context, entry);
  return age < PRESS_SETTLE_MS ? "pressed" : "lane";
}

/** Press the summary on the pane of the run of `entry`, through `context`: a refusal leaves the run to a person, and says why. */
async function pressSummary(context: PoolContext, entry: Entry): Promise<MenuAnswer> {
  const busy = claimPress(context, entry);
  try {
    return await chooseOrRefused(context, entry);
  } finally {
    busy.delete(entry.ticket.key);
  }
}

/** Records the press of the run of `entry` on the pool `context` as under way, and answers the set of the presses that are. */
const claimPress = (context: PoolContext, entry: Entry): Set<string> => {
  const busy = pressing.get(context) ?? new Set<string>();
  pressing.set(context, busy.add(entry.ticket.key));
  return busy;
};

async function chooseOrRefused(context: PoolContext, entry: Entry): Promise<MenuAnswer> {
  try {
    return await choose(context, entry);
  } catch (error) {
    return refusedPress(context, entry, error);
  }
}

async function choose(context: PoolContext, entry: Entry): Promise<MenuAnswer> {
  await chooseFromBoard(context, entry.ticket.key, RESUME_SUMMARY);
  return "pressed";
}

function refusedPress(context: PoolContext, entry: Entry, error: unknown): MenuAnswer {
  if (!(error instanceof PaneInputRefusal)) throw error;
  log(`${entry.batch ?? entry.ticket.key}: its resume menu could not be answered (${error.message})`);
  return "lane";
}

/** When the board last pressed the summary for the run of `entry`, or undefined when its log, read through `context`, holds no press. */
const lastPress = (context: PoolContext, entry: Entry): number | undefined =>
  logOf(context.store.get(), entry.ticket.key).findLast((event) => event.kind === "pane-input" && event.by === "board" && event.sent.startsWith(`choice "${RESUME_SUMMARY}`))?.at;

/** Whether the board answered the menu of the run of `entry` of the pool `context` at or after `since`. */
// eslint-disable-next-line unicorn/consistent-boolean-name -- a function is named for what it reports, and its question word is only for variables
export const menuAnsweredSince = (context: PoolContext, entry: Entry, since: number): boolean => (lastPress(context, entry) ?? -Infinity) >= since;
