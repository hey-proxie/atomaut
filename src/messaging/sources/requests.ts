/** The request source: a row labelled for the chairman, and its newest brief, become the event of one alert, or a reason why none is sent. */
import type { BriefEventParts, BriefEventQuery, RequestEventQuery, RequestEventReading } from "./requests.types.ts";
import { ACT_LABEL, parseChairmanAct } from "./requests/chairman-act.ts";
import { latestBrief } from "./requests/latest-brief.ts";
import type { ChairmanOption } from "./requests/options-block.types.ts";
import { readBrief } from "./requests/read-brief.ts";
import { requestKey } from "./requests/request-key.ts";
import { refusalReason } from "./requests/required-lines.ts";
import { walkLine } from "./requests/step-line.ts";
import type { Walk } from "./requests/steps.types.ts";

export const NEEDS_CHAIRMAN = "needs:chairman";

/**
 * **NO EVENT IS A REFUSAL, AND THE REASON GOES THROUGH `problem`**, the channel the options block already uses: `chairman:correct` (`correct.ts`)
 * shows it to the author before a brief is posted. **A problem NAMES ITSELF**: a refusal begins `alert not sent:` and an options-block problem
 * begins `chairman-options:`, so a grep for either finds only its own kind (#3344).
 *
 * **A PROCEDURE BRIEF IS A PROCEDURE, NOT A CHOICE**: a brief with both a `Steps:` list and an options block is refused, and so is a `Steps:` list that cannot be read (`steps:` names it).
 * `position` is the step the walk is on (1-based), which only a procedure brief uses
 * A malformed options block still means a choice was meant, so it is held to the options lines.
 * A procedure has its own keyboard (Done, Stuck), so an act named beside one draws nothing.
 * The request policy has no hold-down, so the time serves only the core's "already cleared" guard. A row that regains the label is a new episode, so a later time is right.
 * Returns:`act` is the act the brief names for "Do it for me", or null; the event's text carries it, so the OK a press gives is for something he read.
 * @param input the arguments of the request, read from one row
 * @param input.repo the repository the row is in, as `owner/name`
 * @param input.row the row, with its number, title, link and comments
 * @param input.now the time the tick runs at, in milliseconds
 * @param input.position the step the walk is on, 1 when none is given
 */
export function requestEvent({ repo, row, now, position = 1 }: RequestEventQuery): RequestEventReading {
  const brief = latestBrief(row.comments);
  if (brief === null) return noEvent(refusalReason(null, []));
  const read = readBrief(brief);
  if ("refusal" in read) return noEvent(read.refusal);
  const { options, problem, walk, lines } = read;
  const act = walk === null ? parseChairmanAct(brief.body) : null;
  return {
    event: eventOfBrief({ repo, row, now, position }, { lines, act, options, walk }),
    options, walk, act, problem: problem === null ? null : `chairman-options: ${problem}`,
  };
}

function noEvent(problem: string) {
  return { event: null, options: [], walk: null, act: null, problem };
}

function eventOfBrief({ repo, row, now, position }: BriefEventQuery, { lines, act, options, walk }: BriefEventParts): Record<string, unknown> {
  const actLines = act === null ? [] : [`${ACT_LABEL}: ${act}`];
  return {
    key: requestKey(repo, row.number),
    kind: "request", severity: "warning", firstSeenAt: now,
    text: [...lines, ...actLines, ...walkLine(walk, position)].join("\n"),
    links: [row.url],
    resolved: false,
    state: requestState([...lines, ...actLines], options, walk),
  };
}

/**
 * **THE STATE OF A REQUEST IS WHAT IT ASKS, NOT HOW IT IS LABELLED.** `event.ts` suggests "a request's labels", and that would send the
 * chairman an update each time a session adds `in-progress` or `was-ready` to a row that is waiting on them, which is the defect the
 * reminder rule exists to end. A re-briefed ask (a new first line or new options) IS a change worth telling them; a label is not.
 *
 * The steps are part of the ask and their POSITION is not: the walk moving on is the ask being worked, not changed.
 * @param briefLines the ask's lines, as the message carries them
 * @param options the chairman's buttons
 * @param walk the procedure, or null for a brief that is not one
 */
function requestState(briefLines: string[], options: ChairmanOption[], walk: Walk | null): string {
  const steps = walk === null ? [] : walk.steps.map((step, at) => `step ${at + 1}=${step.text}|${step.verify?.read ?? ""}`);
  return [...briefLines, ...options.map((option) => `${option.id}=${option.label}`), ...steps].join("\n");
}
