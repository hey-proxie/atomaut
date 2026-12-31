// @ts-check
/** module: what is sent to a pane: a line of text, some keys, or one choice of the dialog its screen shows */
import { herdrRefusal } from "../../../agents/herdr-agents.ts";
import { readDialogLines } from "../../../sessions/pane-dialog-read.ts";
import { HERDR_CALL_MS } from "../../pool/pool-herdr.ts";
import { readScreen, sendToAgentAsync } from "../../pool-resume/agent-pane.ts";
import type { PaneKey } from "../pane-input-limits.ts";
import type { PaneInput, Picked, Target } from "../pool-pane-input.types.ts";
import { readSafetyPrompt } from "../safety-prompt.ts";
import { pickChoice } from "./choice.ts";
import { PaneInputRefusalError, quoted } from "./refusal.ts";

/**
 * Send the input, and say what was sent.
 *
 * @param target the pane
 * @param input what to type
 */
export async function send(target: Target, input: PaneInput): Promise<string> {
  if (input.kind === "text") return sendText(target, input.text);
  if (input.kind === "keys") {
    await sendKeys(target, input.keys);
    return `keys ${input.keys.join(" ")}`;
  }
  const { choice, keys } = await choiceKeys(target, input.choice);
  await sendKeys(target, keys);
  return `choice "${choice}" (keys ${keys.join(" ")})`;
}

/**
 * Type a line and submit it, unless the pane shows a dialog, as either reader finds one: the dialog reader, or the safety prompt's, which also reads a prompt by its warning's text (HEY-427). herdr refuses a prompt to an agent it reads as blocked, so that refusal says what answers one too.
 *
 * @param target the pane
 * @param text the line
 */
async function sendText(target: Target, text: string): Promise<string> {
  refuseOnDialog(target, await screenBefore(target, "nothing was typed"));
  const refused = await sendToAgentAsync(target.ctx, target, text);
  if (refused === null) return `text "${text}"`;
  const onDialog = refused.includes("agent_blocked") ? "; it is on a dialog, which choice or keys answer" : "";
  throw new PaneInputRefusalError(502, target.clean(`herdr did not take the text for ${target.key}'s pane: ${refused}${onDialog}`));
}

/**
 * THROW when `screen` shows a dialog, saying what answers it.
 *
 * @param target the pane
 * @param screen what it shows
 */
function refuseOnDialog(target: Target, screen: string): void {
  const dialog = readDialogLines(screen)?.dialog;
  if (dialog === undefined && readSafetyPrompt(screen) === null) return;
  const answer = dialog === undefined ? "read it with pane and answer it with keys" : `answer it with choice or keys. Its choices are ${quoted(dialog.choices)}`;
  throw new PaneInputRefusalError(409, `${target.key}'s pane shows a dialog, whose selected choice a text's enter would press: ${answer}`);
}

/**
 * The screen a pane shows before something is typed that depends on it, redacted, so what is matched and quoted is what `pane` shows.
 *
 * @param target the pane
 * @param undone what is not done when herdr cannot read it
 */
async function screenBefore(target: Target, undone: string): Promise<string> {
  const screen = await readScreen(target.ctx, target);
  if (screen === null) throw new PaneInputRefusalError(502, `herdr could not read ${target.key}'s pane, so ${undone}`);
  return target.clean(screen);
}

/**
 * Press keys in order, in one call of herdr's.
 *
 * @param target the pane
 * @param keys what to press, as herdr names each
 */
async function sendKeys(target: Target, keys: readonly PaneKey[]): Promise<void> {
  const { ctx, key, pane, clean } = target;
  try {
    await ctx.herdrCall(["--session", ctx.settings.herdrSession, "agent", "send-keys", pane, ...keys], HERDR_CALL_MS);
  } catch (error) {
    throw new PaneInputRefusalError(502, clean(`herdr did not take the keys for ${key}'s pane: ${herdrRefusal(error)}`));
  }
}

/**
 * The choice of the dialog on a pane's screen that a person named, and the keys that pick it.
 *
 * @param target the pane
 * @param wanted the words the person gave
 */
async function choiceKeys(target: Target, wanted: string): Promise<Picked> {
  const found = pickChoice(await screenBefore(target, "no choice was made"), wanted);
  if ("refusal" in found) throw new PaneInputRefusalError(409, target.clean(`${target.key}'s pane ${found.refusal}`));
  return found;
}
