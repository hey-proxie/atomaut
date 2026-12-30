/**
 * Claude Code's resume menu on the pane of a new-ticket, check or publish run (HEY-481). herdr restores any Claude pane with a bare `claude --resume` after its own
 * restart. Such a run is started again (`board-run-reseat.ts`, HEY-514); the menu is answered on a pane the board keeps, and on a new one that shows it.
 * The answer is the ticket run's ({@link answerMenu}). Such a run has no queue entry, so its press is kept in memory: a board that restarts while the menu still shows presses it once more.
 */
// @ts-check

import { existsSync } from "node:fs";
import { join } from "node:path";

import { chooseOnRunPane } from "../../pane-screen/pool-pane-input.ts";
import { readSafetyPrompt, RESUME_SUMMARY } from "../../pane-screen/safety-prompt.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import type { RunPlace } from "../../pool/pool-paths.types.ts";
import { log } from "../../pool/pool-state.ts";
import { readScreen, sendToAgentAsync } from "../../pool-resume/agent-pane.ts";
import { answerMenu, isWatchingBoardRunMenus, MENU_WATCH_MS } from "../../pool-resume/resume-menu.ts";
import type { MenuRun } from "../../pool-resume/resume-menu.types.ts";
import { CARRY_ON_PROMPT } from "../../pool-resume/resume-prompt.ts";
import { OUTCOME_FILE } from "../../worker-files/worker-files.ts";
import { isStoppedWorking } from "../run-state.ts";
import type { BoardRunSeen, MenuState } from "./board-run-menu.types.ts";

/** Whether each run waited for its person at the last look before the restart watch began, by run name: a restored session can read `working` before its menu shows, which clears the wait. */
const waited = new WeakMap<PoolContext, Map<string, boolean>>();

/** The runs each pool found on the menu, by run name. */
const found = new WeakMap<PoolContext, Map<string, MenuState>>();

/** When each pool last pressed the summary for a run, by run name. */
const pressed = new WeakMap<PoolContext, Map<string, number>>();

const heldBy = <T>(maps: WeakMap<PoolContext, Map<string, T>>, context: PoolContext): Map<string, T> => {
  const held = maps.get(context) ?? new Map<string, T>();
  maps.set(context, held);
  return held;
};

/** Whether the pool `context` saw the run `name` wait for its person at the last look before the restart watch began. */
export const wasWaitingBeforeRestart = (context: PoolContext, name: string): boolean => heldBy(waited, context).get(name) === true;

/** Until when each run started again has its new pane read for the menu, by run name. */
const newPanes = new WeakMap<PoolContext, Map<string, number>>();

/** The run `name` has a new pane, which may show the menu: what the pool `context` found and pressed on the old one is dropped, and the new one is read as after a restart. */
export function watchNewPane(context: PoolContext, name: string): void {
  heldBy(found, context).delete(name);
  heldBy(pressed, context).delete(name);
  heldBy(newPanes, context).set(name, context.now() + MENU_WATCH_MS);
}

const isNewPane = (context: PoolContext, name: string): boolean => context.now() < (heldBy(newPanes, context).get(name) ?? 0);

/**
 * Deal with the resume menu on the run's pane, and answer whether it keeps this look from judging the run: the menu shows and is answered, or the run sits at its prompt after the summary and is told to carry on. A held run is not ended for having no
 * outcome, nor marked as waiting. A grill run that waits is also held while its summary is made, which herdr reads as `working`, so its wait goes on. Only a pass reads a pane.
 * @param context the pool
 * @param run the run as this look read it
 */
export async function holdOnResumeMenu(context: PoolContext, run: BoardRunSeen): Promise<boolean> {
  if (!isWatchingBoardRunMenus(context)) heldBy(waited, context).set(run.place.name, run.waiting);
  if (run.seen === "working") return run.waiting && heldBy(found, context).get(run.place.name)?.owesLine === false;
  if (run.quick || !isPaneRead(context, run)) return false;
  const screen = await readScreen(context, run.place);
  if (!run.isUnderWay()) return true;
  const state = heldBy(found, context).get(run.place.name);
  if (screen === null) return state !== undefined;
  if (readSafetyPrompt(screen)?.kind === "resume-menu") return onMenu(context, run, state);
  if (state === undefined) return false;
  return carryOn(context, run, state);
}

/**
 * Whether a pass reads the pane of a run that is not working: herdr calls it blocked, or it stopped with no outcome and does not wait for its person yet. After a restart, or once found on the menu, a stopped one is read
 * even when it waits. A stopped run that wrote its outcome is never read: it ends on it.
 * @param context the pool
 * @param run the run as this look read it
 * @param run.place where the run is
 * @param run.seen its status
 * @param run.waiting whether it waits for its person
 */
function isPaneRead(context: PoolContext, { place, seen, waiting }: BoardRunSeen): boolean {
  if (!isStoppedWorking(seen)) return true;
  if (existsSync(join(place.dir, OUTCOME_FILE))) return false;
  return !waiting || isWatchingBoardRunMenus(context) || isNewPane(context, place.name) || heldBy(found, context).has(place.name);
}

/** The run of the pool `context` at `place` shows the menu: answered, and kept as found, with what was `known` of it; one `waiting` for its person owes no line. A menu that cannot be answered is said once in the board log. */
async function onMenu(context: PoolContext, { place, waiting }: BoardRunSeen, known: MenuState | undefined): Promise<boolean> {
  const state = known ?? { owesLine: !(waiting || heldBy(waited, context).get(place.name) === true), saidLane: false, saidRefused: false };
  heldBy(found, context).set(place.name, state);
  const answer = await answerMenu(context, menuRunOf(context, place));
  if (answer === "lane" && !state.saidLane) log(`${place.name}: its resume menu is still there, so the run waits for a person at its terminal until its time limit`);
  heldBy(found, context).set(place.name, { ...state, saidLane: answer === "lane" });
  return true;
}

/** The run at `place` as the shared answer takes it, its press kept in the memory of the pool `context`. */
const menuRunOf = (context: PoolContext, place: RunPlace): MenuRun => ({
  key: place.name,
  who: place.name,
  lastPress: () => heldBy(pressed, context).get(place.name),
  press: () => chooseOnRunPane(context, { key: place.name, place, record: () => void heldBy(pressed, context).set(place.name, context.now()) }, RESUME_SUMMARY),
});

/**
 * The run was on the menu and no longer shows it. One that was at work is told once to carry on when it sits at its prompt; one that waited for its person is told nothing.
 * @param context the pool
 * @param run the run as this look read it
 * @param run.place where the run is
 * @param run.seen its status
 * @param state what the board kept of it on the menu
 */
async function carryOn(context: PoolContext, { place, seen }: BoardRunSeen, state: MenuState): Promise<boolean> {
  if (!isStoppedWorking(seen)) return false;
  if (!state.owesLine) {
    heldBy(found, context).delete(place.name);
    return false;
  }
  const refused = await sendToAgentAsync(context, place, CARRY_ON_PROMPT);
  if (refused === null || !state.saidRefused) log(refused === null ? `${place.name} was told to carry on after its summary` : `${place.name} could not be told to carry on, and is tried again on each pass: ${refused}`);
  if (refused === null) heldBy(found, context).delete(place.name);
  else heldBy(found, context).set(place.name, { ...state, saidRefused: true });
  return true;
}
