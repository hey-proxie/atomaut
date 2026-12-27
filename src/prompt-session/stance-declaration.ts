/**
 * The sender's declaration of an order (a decision, an FYI, or none): the flags that say it, what each means, and the note that tells the author what was recorded.
 */
import { ANSWER_PREFIX } from "../project/project-vocabulary.ts";
import type { Stance, StanceParse, StanceValues } from "./stance-declaration.types.ts";

/**
 * THE SENDER'S DECLARATION, AND THE ONLY PLACE IT CAN COME FROM (#2222). Whether an order asks its reader
 * for an answer is known to whoever wrote it and computable by nobody else: on the delivery that filed
 * the row, 22 of the 30 orders that OPENED as a routine report also asked for a decision, so a classifier
 * on the text is wrong in the dangerous direction. It is declared here, recorded on the queue entry, and
 * surfaced in the bundle header (`decisionHeader` in `ticket-mode/seat-prompt/handoff-batch.ts`).
 *
 * It does NOT replace `answer:<session>`. Where a row exists the label stays the answer -- it found 8 of
 * 8 on that delivery. This is for the ask with no row to put it on: a constant to ratify, a policy
 * question, a cross-row ruling.
 */
export const DECISION_FLAG = "--decision";

/** Declares that this order asks for no answer. Also the DEFAULT, so it changes nothing -- it exists so
 * a sender can say so on purpose, and so `--decision --fyi` can be refused as the contradiction it is. */
export const FYI_FLAG = "--fyi";

/** The spelling #2167 shipped, for the same declaration: it exempts a decision from
 * {@link deepQueueRefusal}. It is kept as an ALIAS rather than removed -- the rules file tells authors to
 * type it -- so one declaration does both jobs and there is no second way to say the same thing. */
export const NEEDS_DECISION_FLAG = "--needs-decision";

/**
 * `ORDER` (#3562) IS FOR A PROGRAMMATIC CALLER ONLY, with no flag: a real order that asks for no answer. It wakes its seat as a decision does, but it is
 * not exempt from the deep-queue refusal, which `converse.ts` relies on to reroute the chairman's message when the liaison's inbox is full. A CLI
 * author who types no flag is UNDECLARED, which reads as an FYI.
 * @type {{DECISION: "decision", FYI: "fyi", UNDECLARED: "undeclared", ORDER: "order"}}
 */
export const STANCE: StanceValues = { DECISION: "decision", FYI: "fyi", UNDECLARED: "undeclared", ORDER: "order" };

/**
 * PURE. What the author is told the queue recorded -- the DEFAULT INCLUDED, so it is stated, never silent.
 *
 * A DECISION IS ASKED TO NAME WHAT CLEARS IT (SHOULD, not must). A conclusion that changes what happens
 * next belongs in a field, and the reader of a bundle triages by the header line and then has to act: a
 * row to label `answer:<session>`, or "reply on #928". Where a row exists the label is the answer and
 * this order is the pointer to it, which is why this only advises and refuses nothing.
 *
 * @param stance the sender's declaration
 */
export function stanceNote(stance: Stance): string {
  if (stance === STANCE.DECISION) {
    return "DECLARED DECISION -- recorded on the queue entry, so the bundle header lists this order. "
      + `Say in the text WHAT CLEARS IT: a row to label \`${ANSWER_PREFIX}<session>\`, or "reply on #928". Where a `
      + "row exists, the label is the answer and this order only points at it.\n";
  }
  if (stance === STANCE.FYI) return "DECLARED FYI -- recorded: this order asks for no answer.\n";
  if (stance === STANCE.ORDER) return "A REAL ORDER, NOT AN FYI -- recorded: it wakes its seat, and asks for no answer.\n";
  return `NO DECLARATION, SO THIS IS RECORDED AS FYI (the default). If it asks for an answer, send it `
    + `again with ${DECISION_FLAG} -- the same words are the same order, so it is not queued twice.\n`;
}

/**
 * PURE. Split the declaration off the arguments -- and NEVER LEAVE A FLAG IN THE TEXT.
 *
 * `rest.join(" ")` is the order's text, and its id hashes that text, so a flag left in it would be typed
 * at the reader AND make the same order sent with and without the flag queue twice. That matters most
 * for the declaration: an author who adds `--decision` when re-sending must not thereby send a SECOND
 * order.
 *
 * BOTH FLAGS AT ONCE IS REFUSED, not resolved: an order cannot be both, and picking one for the sender
 * would be inferring the thing this row exists to stop inferring.
 *
 * @param arguments_ the command-line arguments after the program name
 */
export function parseStance(arguments_: readonly string[]): StanceParse {
  const isAsks = arguments_.some((a) => a === DECISION_FLAG || a === NEEDS_DECISION_FLAG);
  const isFyi = arguments_.includes(FYI_FLAG);
  if (isAsks && isFyi) {
    return { refusal: `${DECISION_FLAG} and ${FYI_FLAG} contradict each other: this order either asks its `
      + "reader for an answer or it does not. Pick one -- nothing else can know which.\n" };
  }
  const flags = new Set([DECISION_FLAG, FYI_FLAG, NEEDS_DECISION_FLAG]);
  const rest = arguments_.filter((a) => !a.startsWith("--ledger=") && !flags.has(a));
  return { stance: isAsks ? STANCE.DECISION : (isFyi ? STANCE.FYI : STANCE.UNDECLARED), rest };
}
