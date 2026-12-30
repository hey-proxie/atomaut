/**
 * `later` SNOOZES a request's reminders: one ledger line, the label stays, so it is NOT an answer (`snoozedUntil` is what the watcher reads).
 */

import type { Answered, Press, PressDependencies } from "../answers.types.ts";
import { STATUS } from "../ledger/ledger.ts";
import type { LedgerLine } from "../ledger/ledger.types.ts";
import { reply } from "./answer-reply.ts";
import { ANSWER_DIRECTION, STEPS } from "./answer-writes.ts";

/** How long `later` holds a request's reminders back. */
export const SNOOZE_MS = 24 * 60 * 60 * 1000;

/**
 * `later`: one ledger line, and the row is untouched.
 * @param dependencies the presses' shared dependencies
 * @param press the press, its request and the row it names
 */
export function snooze(dependencies: PressDependencies, press: Press): Answered {
  const { now, ledger } = dependencies;
  const { accepted, request, ref, name, lines } = press;
  const held = snoozedUntil(lines, request, now());
  if (held !== null) return reply({ accepted, reason: "already-snoozed", request, text: `Already snoozed until ${new Date(held).toISOString()}. ${name} still needs you.` });
  const until = new Date(now() + SNOOZE_MS).toISOString();
  ledger.append({ direction: ANSWER_DIRECTION, request, messageRef: ref, step: "snooze", via: "button", until });
  return reply({ accepted, reason: "snoozed", request, text: `Snoozed: no reminders about ${name} until ${until}. It still needs you.` });
}

/**
 * When `request`'s reminders are held back until, or null when they are not. A snooze ends when the request is ANSWERED or CLEARED after it: that
 * request is then a new ask, and 24 hours of silence earned by the old one must not swallow it. Epoch milliseconds.
 * @param lines the ledger's lines
 * @param request the request whose reminders are asked about
 * @param nowMs the time now, in epoch milliseconds
 */
export function snoozedUntil(lines: LedgerLine[], request: string, nowMs: number): number | null {
  let until: number | null = null;
  for (const line of lines) {
    if (line.direction === ANSWER_DIRECTION && line.request === request) until = answerUntil(line, until);
    else if (line.key === request && line.kind === "cleared" && line.status === STATUS.sent) until = null;
  }
  return until !== null && until > nowMs ? until : null;
}

function answerUntil(line: LedgerLine, until: number | null): number | null {
  if (line.step === "snooze") return Date.parse(String(line.until));
  if (line.step === STEPS.at(-1)) return null;
  return until;
}
