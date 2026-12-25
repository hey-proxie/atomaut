/**
 * How the port gets a seat's reviewer moving again: answering the trust dialog that blocks it, and continuing a reviewer by interrupting its turn when it is working and telling it to go on.
 */
import { answerDialog, readPaneDialog } from "../reviewer-dialog.ts";
import { listedOf, readPane } from "./herdr-reads.ts";
import { seatEngineOf } from "./engines.ts";
import { BLOCKED_STATUS, forgetIdle, isSeatWorking } from "./reviewer-status.ts";
import { seatOf } from "./seats.ts";
import { boardOf, sleepOf } from "./port-context.ts";
import type { Context, Seat } from "./port-context.types.ts";
import type { DialogAnswerOptions } from "./reviewer-unstick.types.ts";
import type { PaneDialog } from "../reviewer-dialog.types.ts";
import type { PromptAnswer, ReviewerDialog, ReviewerRef } from "../../../src/plugins/contracts/reviewer.types.ts";
import type { ReviewerBoard } from "../../../src/plugins/manifest.types.ts";

/** What the reviewer a stalled one is continued with is told (HEY-260). */
export const CONTINUE_WORDS = "Continue the review of this head from where you stopped, in the same checkout. Run a long command so that it prints progress while it runs. Post your verdict through the door as you were first asked.";

/** How long a continue waits for the interrupted turn to stop, and how often it looks. */
const INTERRUPT_WAIT_MS = 10_000;
const INTERRUPT_LOOK_MS = 1000;

/**
 * Looks at the pane of a seat's reviewer when herdr lists it `blocked` (A11-221, contract 1.6), and answers Codex's trust dialog for a repository the host file names (`answerDialog`). Any other dialog is `stuck`, with its
 * first line, and nothing is pressed. A dialog in a Claude reviewer's pane is never answered (HEY-397). Null when the reviewer is not blocked (its pane is left unread) or its pane shows no dialog; `unread` when herdr cannot be asked or the pane cannot be read, which says nothing of a dialog.
 * `context` is the port's, and `pr` and `head` name the reviewer's pull request and head.
 */
export async function unblockReviewer(context: Context, { pr, head }: ReviewerRef): Promise<ReviewerDialog | null> {
  const seat = seatOf(context, pr);
  const board = boardOf(context);
  if ("refusal" in seat || board.heads.get(seat.label) !== head) return null;
  const agents = await listedOf(context);
  if (agents === null) return { unread: `herdr did not list the ${board.session} session` };
  if (agents.every((agent) => !(agent.label === seat.label && agent.status === BLOCKED_STATUS))) return null;
  const pane = await readPane(board, seat.label);
  if (typeof pane !== "string") return pane;
  const seen = readPaneDialog(pane, board.herdr.readDialogLines);
  return seen === null ? null : judgeDialog(context, { board, label: seat.label, head, seen });
}

/** What becomes of the dialog that `dialog` names: a Claude reviewer's is `stuck` and nothing is pressed, and another is answered as {@link answerSeenDialog} does, through `context`. */
async function judgeDialog(context: Context, dialog: { board: ReviewerBoard; label: string; head: string; seen: PaneDialog }): Promise<ReviewerDialog> {
  const { label, head, seen } = dialog;
  if (seatEngineOf(context, label, head)?.engine !== "claude") return answerSeenDialog(context, dialog);
  return { stuck: seen.first, text: seen.text, ...(seen.trust === null ? {} : { trust: true as const }) };
}

/**
 * Answers the dialog `seen` in the pane of the seat `label` at `head`, pressing through `board`, and counts the answer in `context` when a key was tried. An answer is counted when a key was tried, so a press
 * herdr keeps refusing does not go on for ever. `context` is the port's, `board` the board the press goes through, `label` the seat's label, `head` the head the reviewer was started for, and `seen` the dialog read from the pane.
 */
async function answerSeenDialog(context: Context, { board, label, head, seen }: DialogAnswerOptions): Promise<ReviewerDialog> {
  const key = `${label}@${head}`;
  const answers = context.trustAnswers.get(key) ?? 0;
  const codex = context.seams.codexTrust;
  let isPressed = false;
  const answer = await answerDialog({ seen, answers,
    ensure: codex?.ensure ?? (() => ({ kind: "refused", file: "", reason: "the port is given no Codex trust to ask" })),
    press: () => { isPressed = true; return isEnterSent(board, label); } });
  if (isPressed) context.trustAnswers.set(key, answers + 1);
  return answer;
}

/**
 * Sends `enter` to the seat's agent, which answers the dialog's selected option: whether herdr took it. `board` is the board the press goes through, and `label` the seat's.
 */
async function isEnterSent(board: ReviewerBoard, label: string): Promise<boolean> {
  try {
    await board.runAsync(["--session", board.session, "agent", "send-keys", board.herdr.agentName(label), "enter"]);
    return true;
  } catch {
    return false;
  }
}

export async function continueHeld(context: Context, seat: Seat, pr: string): Promise<PromptAnswer> {
  const working = await isSeatWorking(context, seat.label);
  if (working === null) return { refusal: `no continue for ${pr}: herdr did not list the ${boardOf(context).session} session` };
  const failed = await interruptAndPrompt(context, seat.label, working ? "interrupts" : "prompts");
  if (failed !== null) return { refusal: `no continue for ${pr}: ${failed}` };
  forgetIdle(context, seat.label);
  return { prompted: true };
}

/** Sends the seat `label`, through `context`, an Escape when `turn` is `interrupts`, then the continue message: null, or why herdr would not take one. */
async function interruptAndPrompt(context: Context, label: string, turn: "interrupts" | "prompts"): Promise<string | null> {
  try {
    await interruptThenPrompt(context, label, turn);
    return null;
  } catch (error: unknown) {
    return boardOf(context).herdr.firstLine(error);
  }
}

async function interruptThenPrompt(context: Context, label: string, turn: "interrupts" | "prompts"): Promise<void> {
  if (turn === "interrupts") await interrupt(context, label);
  await toAgent(context, label, ["prompt", CONTINUE_WORDS]);
}

/** Sends keys or words to the seat `label`'s agent through `context`, as herdr's `agent` `verb` with `what`. */
function toAgent(context: Context, label: string, [verb, what]: readonly [string, string]): Promise<string> {
  const { session, runAsync, herdr } = boardOf(context);
  return runAsync(["--session", session, "agent", verb, herdr.agentName(label), what]);
}

/** Interrupts the turn of the seat `label` through `context`, and waits for it to stop. */
async function interrupt(context: Context, label: string): Promise<void> {
  await toAgent(context, label, ["send-keys", "esc"]);
  await turnStopped(context, label);
}

/** Waits, up to {@link INTERRUPT_WAIT_MS}, for herdr to stop saying, through `context`, that the seat `label` is working. A turn that goes on is prompted all the same: Codex queues the message. */
async function turnStopped(context: Context, label: string): Promise<void> {
  const sleep = sleepOf(context);
  for (let waited = 0; waited < INTERRUPT_WAIT_MS; waited += INTERRUPT_LOOK_MS) {
    await sleep(INTERRUPT_LOOK_MS);
    if (await isSeatWorking(context, label) === false) return;
  }
}
