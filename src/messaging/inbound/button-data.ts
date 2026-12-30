/**
 * A BUTTON'S `callback_data`, A CLOSED VOCABULARY: what a button carries, and the one reading of it.
 */

import type { ButtonData } from "../inbound.types.ts";

const OPTION_PREFIX = "ans:";

const ACTION_PREFIX = "act:";

/** The same shape `parseChairmanOptions` accepts for an option id (`sources/requests/options-block.ts` `OPTION_ID`); `inbound.test.ts` pins the two together, because this module is a leaf and does not import it. */
const OPTION_ID_SHAPE = /^[A-Za-z0-9_-]{1,16}$/;

/** The fixed words a button may carry beside an option id: the closed set of the chairman's point 5 (Approve, Done, Stuck, Later, Explain more, Do it for me). */
export const BUTTON_ACTIONS = Object.freeze(["approve", "done", "stuck", "later", "explain", "forme"]);

/**
 * What a button offering that option carries as `callback_data`.
 * @param optionId the option's id
 */
export function optionData(optionId: string): string {
  return `${OPTION_PREFIX}${optionId}`;
}

/**
 * What a button for that word (one of `BUTTON_ACTIONS`) carries as `callback_data`.
 * @param action one of `BUTTON_ACTIONS`
 */
export function actionData(action: string): string {
  return `${ACTION_PREFIX}${action}`;
}

/**
 * The one reading of a button's data. PURE, and `unknown` for everything outside the vocabulary: no prefix, an id of the wrong shape, a word not in the set.
  * Button data is read back from Telegram, so it is the chat's and not the organisation's: a press the organisation never drew must reach nothing.
  * @param data the button's callback data
 */
export function parseButtonData(data: unknown): ButtonData {
  if (typeof data !== "string") return { kind: "unknown" };
  if (data.startsWith(OPTION_PREFIX)) {
    const id = data.slice(OPTION_PREFIX.length);
    return OPTION_ID_SHAPE.test(id) ? { kind: "option", id } : { kind: "unknown" };
  }
  const name = data.startsWith(ACTION_PREFIX) ? data.slice(ACTION_PREFIX.length) : null;
  return name !== null && BUTTON_ACTIONS.includes(name) ? { kind: "action", name } : { kind: "unknown" };
}
