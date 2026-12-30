/**
 * The buttons a request message and a walk step carry, and the words each one says: the closed set of the chairman's point 5.
 */
import { actionData, optionData } from "../inbound/button-data.ts";
import { RETRY_BUTTONS, STEP_BUTTONS } from "../watch/walk.ts";
import type { ActionButton, KeyboardOption, WalkActionOptions } from "./keyboards.types.ts";

/** The words a button may say, by the action it carries: the closed set of chairman point 5. */
export const ACTION_LABELS = Object.freeze({
  approve: "Approve", done: "Done", stuck: "Stuck", later: "Later", explain: "Explain more", forme: "Do it for me",
} as Record<string, string>);
/** Presses that resolve the request, as an option does, and so carry an option of their own. */
export const RESOLVING = new Set(["approve", "done"]);
/** Presses that leave the request asking. */
export const SIDE_ACTIONS = new Set(["later", "explain", "stuck", "forme"]);
/** The most buttons one message carries (Telegram's own limit is far higher; a phone's screen is the limit): the two fixed buttons leave this many for options. */
const MAX_BUTTONS = 8;
const FIXED_BUTTONS = 2;
/** The extra fixed button a brief that names an act adds. */
const FORME_BUTTONS = 1;
const MAX_BUTTON_LABEL = 64;

/**
 * What a request message's button carries as `callback_data`. Only the option id: the row comes from the ledger, so the 64 bytes
 * Telegram allows are never the limit.
 * @param optionId the option's id
 */
export function buttonData(optionId: string): string {
  return optionData(optionId);
}

/**
 * The keyboard a request message carries: its options, or Approve when it offers none, then Explain more and Later, then "Do it for me" when the brief names the
 * act it would do (a11ign/a11ign#3982: with no act named a press would OK an unnamed act, and the OK must be for a stated one). A request with more options than
 * the keyboard has room for carries NO keyboard (all or nothing, as `parseChairmanOptions` is): typing an answer still works, and a row of buttons
 * missing the option the chairman meant is a quieter wrong than none. The room is counted WITH the act's button, so the button is never what is dropped.
 *
 * `act` is the act the brief names, from `parseChairmanAct`; null or absent draws no "Do it for me".
 * @param options the options the brief offers
 */
export function requestActions(options: KeyboardOption[], act: string | null = null): ActionButton[] {
  if (options.length > MAX_BUTTONS - FIXED_BUTTONS - (act === null ? 0 : FORME_BUTTONS)) return [];
  const names = act === null ? ["explain", "later"] : ["explain", "later", "forme"];
  const answers = options.length > 0
    ? options.map(({ id, label }) => ({ label: `${id}: ${label}`.slice(0, MAX_BUTTON_LABEL), data: optionData(id) }))
    : [{ label: ACTION_LABELS.approve, data: actionData("approve") }];
  return [...answers, ...buttonsOf(names)];
}

/**
 * The buttons for these words, in this order.
 * @param names the words, each an action
 */
export function buttonsOf(names: readonly string[]): ActionButton[] {
  return names.map((name) => ({ label: ACTION_LABELS[name], data: actionData(name) }));
}

/**
 * A walk step's keyboard: Done, Stuck and Explain more (a11ign/a11ign#3425, chairman point 3), or after a read that did not show the step, Done again, Stuck and Later.
 * @param options the options the walk's keyboard takes
 * @param options.retry whether the read did not show the step
 */
export function walkActions(options: WalkActionOptions = {}): ActionButton[] {
  const { retry = false } = options;
  return buttonsOf(retry ? RETRY_BUTTONS : STEP_BUTTONS);
}
