/**
 * WHICH ROW: THE LEDGER, NEVER THE MESSAGE. The bot message the press sits under (or the reply points at) is looked up among the ledger's SENT lines, and only a `request:` key is an
 * answerable thing. A chat message cannot name a row of its own choosing.
 */

import type { RequestProgress } from "../answers.types.ts";
import type { Accepted } from "../inbound.types.ts";
import { isKeyed,STATUS } from "../ledger/ledger.ts";
import type { KeyedLine, LedgerLine } from "../ledger/ledger.types.ts";
import { parseRequestKey } from "../sources/requests/request-key.ts";
import { stepMessageOf } from "../watch/walk.ts";
import { ANSWER_DIRECTION, STEPS } from "./answer-writes.ts";

const refOf = (id: number | null): string | null => (Number.isSafeInteger(id) ? String(id) : null);

/**
 * The SENT line of the message a press sits under, or of the message a reply points at, when it is a request's or a walk step's. A reply to something that
 * is not a request is conversation (row 10); a button under something that is not one is the chairman's to be told.
 * @param lines the ledger's lines
 * @param accepted the value `createInbound` minted
 */
export function targetOf(lines: LedgerLine[], accepted: Accepted) {
  const ref = refOf(accepted.kind === "button" ? accepted.messageId : accepted.replyToMessageId);
  const sent = ref === null ? null : sentRequest(lines, ref) ?? stepMessageOf(lines, ref);
  return sent === null || ref === null ? null : { ref, sent };
}

/**
 * The SENT line of message `ref`, when it is a request's.
 * @param lines the ledger's lines
 * @param ref the message's id
 */
function sentRequest(lines: LedgerLine[], ref: string): KeyedLine | null {
  return lines.find((line): line is KeyedLine => isSentUnder(line, ref) && isKeyed(line) && parseRequestKey(line.key) !== null) ?? null;
}

const isSentUnder = (line: LedgerLine, ref: string): boolean =>
  line.direction !== "in" && line.direction !== ANSWER_DIRECTION && line.status === STATUS.sent && line.providerMessageId === ref;

export function progressOn(lines: LedgerLine[], request: string, ref: string): RequestProgress {
  const mine = lines.filter((line) => line.direction === ANSWER_DIRECTION && line.request === request && line.messageRef === ref && STEPS.includes(String(line.step)));
  return { done: new Set(mine.map((line) => String(line.step))), option: mine.find((line) => line.step === STEPS[0])?.option ?? null };
}
