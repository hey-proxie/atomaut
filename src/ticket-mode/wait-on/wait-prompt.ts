import type { OutPath } from "../board-view/file-holds/file-release.types.ts";
import type { AskAnswer } from "../session-asks/session-answers.types.ts";
import type { Woke } from "./index.types.ts";
import type { DeclaredWakeParts, WakeBound } from "./wait-prompt.types.ts";
import { oneLine, subjectOf } from "./wait-types.ts";
import { lineOf } from "./wait-verdict.ts";
import type { Verdict } from "./wait-verdict.types.ts";

/** The sentence for each of `answers`, the ask in full: asks often share their first words. PURE. */
const alsoAnswered = (answers: readonly AskAnswer[]): string =>
  answers.map(({ ask, result }) => ` The person's session also answered "${oneLine(ask)}": ${oneLine(result)}.`).join("");

/** `verdict` with the line of each ask `answers` answers, read before the answer arrived, saying so instead of that it has none. PURE. */
const withAnswered = (verdict: Verdict, answers: readonly AskAnswer[]): Verdict => ({ ...verdict, lines: verdict.lines.map((line) => answeredLine(line, answers)) });

function answeredLine(line: string, answers: readonly AskAnswer[]): string {
  const stale = answers.map(({ ask }) => ({ kind: "session", ask }) as const).find((wait) => line === lineOf({ wait, status: "pending", result: null }));
  return stale === undefined ? line : `${subjectOf(stale)} was answered since the board last read it`;
}

/** The asks of the session whose answers the prompt for `verdict` words: a finished or failed wait names each item that ended, a pending one only what is pending. PURE. */
export const wordedAsks = (verdict: Verdict | null): string[] =>
  (verdict === null || verdict.outcome === "pending" ? [] : verdict.ended.flatMap((wait) => (wait.kind === "session" ? [wait.ask] : [])));

/** What every wake ends with: act on it, and do not wait on the same thing again. */
const ACT = "Act on it: write the outcome the run ended on, or a new working outcome for anything you still wait on, and do not declare the same wait again.";

/** What the wake of a box wait ends with instead (HEY-532): something outside the board may take a box first. */
const BOX_ACT = "Act on it: write the outcome the run ended on, or a new working outcome for anything you still wait on, and do not declare the same wait again, unless a box named here was taken before you leased it: then declare the same fleetBoxes wait again.";

/** What the wake of a stuck run ends with instead (HEY-264): the run goes on, so the same wait may be declared again. */
const STUCK_ACT = "Act on the failures, or write a new working outcome: you may declare the run again to wait for the rest, or wait on one job or artifact of it instead (add \"job\" or \"artifact\" to the ciRun item). You will not be told again that this attempt is stuck.";

/**
 * The line sent to a worker whose own background work, held by its shell or Monitor, passed the bound of its wait. PURE.
 * @param deadline the bound the wait passed, as an ISO time
 */
const undeclaredPrompt = (deadline: string): string => `your wait has passed its bound (${deadline}); check it and carry on`;

/**
 * What to tell a worker the board woke, as one line: for a declared wait the verdict it was woken on (the latest reading), for an undeclared one the bound it passed. `verdict` is null for an undeclared wait, which has no
 * reading. `deadline` is the wait's, as an ISO time. PURE. A new line typed into a pane would submit the prompt early, so the text stays one line.
 * @param woke the wake the board made for the wait
 * @param verdict the latest reading of the wait's items, null for an undeclared wait
 * @param said the wait's bound, in ms since the epoch (`deadline`), and the session's `answers` the worker has not been told and `verdict` does not word, added after what happened
 * @param said.deadline the wait's bound, in ms since the epoch
 * @param said.answers the answers to add
 * @param said.held the files the run gave up that another run still holds
 */
export function wakePrompt(woke: Woke, verdict: Verdict | null, { deadline, answers = [], held = [] }: WakeBound): string {
  const until = new Date(deadline).toISOString();
  const said = verdict === null ? `${undeclaredPrompt(until)}${alsoAnswered(answers)}` : declaredPrompt({ woke, verdict: withAnswered(verdict, answers), deadline: until, also: alsoAnswered(answers) });
  return `${said}${stillOut(held)}`;
}

/** The sentence for `held`, the files the run gave up that another run still holds (HEY-595), or nothing. PURE. */
function stillOut(held: readonly OutPath[]): string {
  if (held.length === 0) return "";
  const named = held.map(({ path, key, pull }) => `${oneLine(path)} is with ${key}${pull === undefined ? "" : ` #${pull}`}`).join(", ");
  return ` Files you gave up while you waited are still out: ${named}. Do not edit them; to wait for one, declare {"file":"<repo>:<path>"}.`;
}

/**
 * The one line sent to a worker woken for a declared wait: what each item came to, from the latest reading. PURE.
 * @param said the wake, the latest reading, the bound and the other answers
 * @param said.woke the wake the board made, with whether the run is stuck
 * @param said.verdict the latest reading of the wait's items
 * @param said.deadline the wait's bound as an ISO time
 * @param said.also the sentences for other answers
 */
function declaredPrompt({ woke, verdict, deadline, also }: DeclaredWakeParts): string {
  const lines = verdict.lines.join("; ");
  if (verdict.outcome === "failed") return `Your wait failed: ${verdict.reason}. All of it: ${lines}.${also} ${woke.stuck === undefined ? actOf(verdict) : STUCK_ACT}`;
  if (woke.why === "late") return `Your wait passed its deadline (${deadline}) with these still pending: ${lines}.${also} Check them, then carry on, or write a new working outcome with a new until if they are still worth waiting for.`;
  return `What you waited on has finished: ${lines}.${also} ${actOf(verdict)}`;
}

const actOf = ({ ended }: Verdict): string => (ended.some((wait) => wait.kind === "fleetFree" && wait.boxes !== undefined) ? BOX_ACT : ACT);
