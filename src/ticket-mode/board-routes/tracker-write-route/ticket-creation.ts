// @ts-check
/** module: the one write that creates a ticket with its Decisions entry, behind `file_ticket` and the board's own filings */
import { hasFeatures } from "../../../plugins/has-features.ts";
import { withDecision } from "../../decisions/answer-decision.ts";
import { firstLine } from "../../decisions/decision-route.ts";
import { dateOf } from "../../pool/pool-answer.ts";
import type { Answer } from "../index.types.ts";
import { earlierTicket } from "../repeated-writes.ts";
import type { CreatingDependencies, TicketFiling, TitledTicket, TrackerWriteDependencies } from "../tracker-write-route.types.ts";
import { refuse } from "./request-checks.ts";

/** The words a tracker refuses a new ticket with when its plan's limit is reached: Linear's "usage limit exceeded" (2026-12-05). */
export const LIMIT_REFUSAL = /usage limit exceeded/i;

/** The sentence for a tracker whose plugin cannot file. */
export const NO_FILING = "this instance's tracker cannot file tickets (its plugin does not implement createTicket, tracker contract 1.10): nothing was filed";

/**
 * File `filing` through `dependencies`' tracker, the one write behind `file_ticket` and the board's own filings (A11-554): the ticket is created with its Decisions entry in its description, and with the instance's ticket label, which
 * `createTicket` gives it. A refusal for the plan's limit is told to `dependencies.noteRefused`, and a ticket filed to `dependencies.noteFiled`, as the tracker's full report needs (A11-535). Answers `[200, { key, url, team, label, title, heading }]` for the
 * ticket filed, `[400, { error }]` for a tracker that cannot file, and `[502, { error }]` for one that refused.
 */
export async function fileWith(dependencies: TrackerWriteDependencies, filing: TicketFiling): Promise<Answer> {
  const { source } = dependencies;
  if (!hasFeatures(source, "createTicket")) return refuse(400, NO_FILING);
  return (await earlierTicket(source, filing)) ?? createFiled({ ...dependencies, source }, filing);
}

/** The ticket of `filing` created through `dependencies`' tracker, which can create, and dated as they say. */
async function createFiled(dependencies: CreatingDependencies, filing: TicketFiling): Promise<Answer> {
  const { source, now } = dependencies;
  const entered = withDecision(filing.description, { text: filing.decision, who: filing.who, date: dateOf(now()) });
  const { title, priority, parent } = filing;
  try {
    return filedAnswer(dependencies, { ...(await source.createTicket({ title, description: entered.description, priority, parent })), title }, entered.heading);
  } catch (error) {
    return refusedFiling(dependencies, firstLine(error));
  }
}

/** The answer to a ticket the tracker filed, `filed` with its title, under the Decisions `heading`: told to `dependencies`, which ends a report of a full tracker, and with a note when that could not be recorded. */
function filedAnswer(dependencies: TrackerWriteDependencies, filed: TitledTicket, heading: string): Answer {
  const unrecorded = dependencies.noteFiled?.() ?? null;
  return [200, { ...filed, heading, ...(unrecorded !== null && { note: unrecorded }) }];
}

/** The answer to a ticket the tracker refused with `words`: a refusal for its plan's limit is told to `dependencies`, which reports it at once, and the answer says when that could not be recorded. */
function refusedFiling(dependencies: TrackerWriteDependencies, words: string): Answer {
  const unrecorded = LIMIT_REFUSAL.test(words) ? dependencies.noteRefused?.(words) ?? null : null;
  return refuse(502, `the tracker did not file the ticket: ${words}${unrecorded === null ? "" : `; ${unrecorded}`}`);
}
