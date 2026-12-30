/**
 * ANSWERS (a11ign/a11ign#2908, decision 2(c)): A BUTTON PRESS OR A REPLY RESOLVES A REQUEST ON ITS OWN ROW. The function that writes a
 * chairman-attributed row comment, so it is the one `isAccepted` (./inbound.ts) exists for.
 *
 * WHAT ONE ANSWER WRITES, IN THIS ORDER, and the order is the design: (1) a row comment carrying the provenance line, (2) `needs:chairman`
 * removed (taking the label off IS the act of answering), (3) `answer:ceo` set so `ceo` is woken with the answer as data. **The label
 * steps are last so a failed comment leaves the row still asking**, never answered-and-silent.
 *
 * **THE LEDGER IS THE MEMORY, AS IN THE CORE AND THE INBOUND.** Each completed step is a ledger line (`direction: "answer"`), so:
 *   * the same press twice writes once, and a button pressed after the row was answered gets "already answered", not a second comment;
 *   * a failure BETWEEN steps is resumed by the next press, which does only the steps the ledger lacks. Without that, a failure after (2)
 *     leaves a row with neither label, and the next press would see "label gone" and write nothing: answered, silent, and nobody woken.
 * The lines carry NO `key` field, so the fold in ledger.ts (which skips lines without a string `key`) never mistakes one for a
 * notification, and no text of the chairman's: ids, a step, the option id.
 *
 * **A PRESS ANSWERS THE MESSAGE IT SITS UNDER.** If a row is re-asked, a press on the OLD message is "already answered" (its steps are
 * done), not an answer to the new ask. A reply to the CLEARED or a reminder message of a request that is asking again does answer the
 * new ask: those messages name the row, and the row is what is asking.
 *
 * **THE BUTTONS, AND WHAT EACH ONE MEANS (a11ign/a11ign#3423).** The vocabulary is closed and `inbound.ts`'s (an unknown `callback_data` never reaches
 * here); the meaning is this module's, and it is routed by the ledger-known message the press sits under, never by the data:
 *   * an option id, `approve` or `done` RESOLVES the request: the three writes above, unchanged. (`done` outside a walk-through is the answers path;
 *     the walk-through's step advance is C2's and is not here.)
 *   * `later` SNOOZES the request's reminders for 24 hours: one ledger line, the label stays, so it is NOT an answer (`snoozedUntil` is what the watcher reads).
 *   * `explain` and `stuck` each send the LIAISON one order (`./answers/liaison-order.ts`).
 *   * `forme` ("Do it for me") is his OK for a session's ask, and is NOT an answer (`./answers/side-actions.ts`).
 * A press on a message whose request is answered (or no longer asking) is told so, and its keyboard is taken off (`clearKeyboard`): a second press cannot happen.
 *
 * **A REQUEST WHOSE BRIEF HAS A `Steps:` LIST IS WALKED** (`./answers/walk-press.ts`).
 *
 * WHAT THIS DOES NOT DO: send anything. It returns what the caller (the listener) must send, as `inbound.handle` does, and it is handed
 * a GitHub writer rather than reaching for `gh`. THE REPLY TARGET IS IN THE BRANDED VALUE (`replyToMessageId`, minted by `inbound.ts`), so
 * there is no unbranded input: it can only choose WHICH ledger-known request the chairman's verified text lands on, never widen what a
 * verified answer may do.
 *
 * **THE CHAIRMAN'S TEXT IS QUOTED, NEVER PASTED.** Row comments are read by line-anchored parsers (`Not-before:`, `Acceptance:`) and by a
 * regex for the `chairman-options` HTML comment, so a reply is written as a blockquote with its HTML comment markers escaped.
 */

import type { Answered, AnswerPress, AnswersSetup, Chairman, PressDependencies } from "./answers.types.ts";
import { reply } from "./answers/answer-reply.ts";
import { targetOf } from "./answers/press-target.ts";
import { pressOn } from "./answers/request-press.ts";
import { isAccepted } from "./inbound.ts";
import type { Accepted } from "./inbound.types.ts";
import { createWalk } from "./watch/walk.ts";

export { PROVENANCE } from "./answers/answer-provenance.ts";
export { answerComment } from "./answers/answer-texts.ts";
export { ACTION_LABELS, buttonData, requestActions, walkActions } from "./answers/keyboards.ts";

/**
 * `readers` are the checked-facts reads a walk's `Verify:` runs through; without them a procedure request is refused. `orders` is what `explain` and `stuck` ask the liaison through; without it those presses are told there is nobody to ask, and nothing is queued.
 *   `answerLabel` is the label that wakes `ceo` with the answer (the vocabulary's answer prefix + `ceo`). It is an INPUT, not a literal here,
 *   because the messaging modules are leaves that do not read the tool's vocabulary and `project-vocabulary.test.ts` refuses a copy in code.
 * Refuses ids that are not integers now, rather than at the first answer: `isAccepted` throws for them. Two presses of one button are one at a time, so that
 * neither reads "nothing done yet". `accepted` is what `createInbound(...).handle` minted for THIS chairman; anything else is refused.
 * @param setup the ledger, GitHub, the chairman's ids, the answer label, the clock, the liaison's port and the readers
 * @throws {TypeError} for a value `inbound.ts` did not mint for this chairman
 */
export function createAnswers(setup: AnswersSetup) {
  checkAnswersSetup(setup);
  return { answer: queuedAnswer(pressDependenciesOf(setup), setup.chairman) };
}

function checkAnswersSetup({ chairman, answerLabel }: AnswersSetup): void {
  isAccepted(null, chairman);
  if (typeof answerLabel !== "string" || answerLabel === "") throw new TypeError("createAnswers needs the answerLabel to set (a non-empty string)");
}

function pressDependenciesOf({ ledger, github, answerLabel, now, orders, readers }: AnswersSetup): PressDependencies {
  const walks = readers === undefined ? undefined : createWalk({ ledger, readers, now });
  return { ledger, github, answerLabel, now, orders, walks };
}

function queuedAnswer(dependencies: PressDependencies, chairman: Chairman): AnswerPress {
  let queue = Promise.resolve();
  return (accepted: unknown) => {
    refuseUnlessAccepted(accepted, chairman);
    const run = (async () => { await queue; return resolve(dependencies, accepted); })();
    queue = (async () => { try { await run; } catch (error) { void error; } })();
    return run;
  };
}

function refuseUnlessAccepted(accepted: unknown, chairman: Chairman): asserts accepted is Accepted {
  if (!isAccepted(accepted, chairman)) throw new TypeError("only a value minted by createInbound for this chairman may write to a row");
}

async function resolve(dependencies: PressDependencies, accepted: Accepted): Promise<Answered> {
  const isButton = accepted.kind === "button";
  const lines = dependencies.ledger.read();
  const target = targetOf(lines, accepted);
  if (target === null) return isButton ? reply({ accepted, reason: "unknown-message", request: null, text: "That message is not a request I can resolve. Nothing was written." }) : { action: "not-an-answer" };
  return pressOn(dependencies, { accepted, isButton, lines, ref: target.ref, sent: target.sent });
}
