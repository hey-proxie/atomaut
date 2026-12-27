// @ts-check
/**
 * module: what code decides about a reviewer's ask before and after the model is asked (HEY-52) -- PURE. A live run and the replay of past asks both decide through these, so the replay's score is of the gates that run.
 */
import { plain } from "../round-limits/standoff-dispute.ts";
import { decisionsWithoutAutomatic } from "./entry.ts";
import type { Verdict } from "./review-gate.types.ts";

/** What the model answered must open with for the departure to be accepted. */
const ACCEPTS = /^\W*yes\b/i;

/** The shortest quoted span that can name a decision: a shorter one is in any text. */
const SPAN_MIN_CHARS = 25;

/** `text` as a quote of a decision is compared: list marks, emphasis, the kind of apostrophe, case, spacing and a closing stop aside. PURE. */
export const compared = (text: string): string => plain(text.replaceAll(/[‘’]/g, "'")).replace(/[.;:]+$/, "");

/**
 * The first span the verdict quotes that a line of the plan's decisions holds, or null. PURE.
 *
 * @param plan the plan's decisions, as the plan words them
 * @param verdict the verdict read
 */
export function planDecisionIn(plan: string, verdict: Verdict): string | null {
  const lines = plan.split("\n");
  return verdict.quoted.find((span) => isHeldByALine(lines, span)) ?? null;
}

function isHeldByALine(lines: readonly string[], span: string): boolean {
  const wanted = compared(span);
  return wanted.length >= SPAN_MIN_CHARS && lines.some((line) => compared(line).includes(wanted));
}

/**
 * Whether the plan decision is a line of the ticket's own Decisions too, which only a person may change. PURE.
 *
 * @param description the ticket's description
 * @param decision the plan decision departed from
 */
export const isTicketDecision = (description: string, decision: string): boolean => isHeldByALine((decisionsWithoutAutomatic(description) ?? "").split("\n"), decision);

/**
 * What the model is asked. Its own words name nothing of the never list, which reads the whole question. PURE.
 *
 * @param decision the plan decision departed from
 * @param reading2 what the reviewer recommends recording
 */
export function reviewQuestion(decision: string, reading2: string): string {
  return [
    "A reviewer found that a pull request departs from this decision of the ticket's plan, and asks whether the departure is accepted.",
    `The plan decision: "${decision}"`,
    `What the reviewer recommends recording: ${reading2}`,
    "Answer \"yes\" ONLY if the evidence in the reviewer's verdict and the pull request's description shows that the premise of the plan decision is false, AND accepting the departure goes against no line of the ticket's Acceptance, Done-when or Decisions. Otherwise answer \"no\".",
    "A plan decision is not a person's decision, so departing from it is not by itself `contradicts`.",
  ].join("\n");
}

/** Whether the model's `answer` accepts the departure. PURE. */
export const isAccepting = (answer: string): boolean => ACCEPTS.test(answer);
