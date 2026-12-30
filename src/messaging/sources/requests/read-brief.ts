/** One brief read into its buttons, procedure and lines, or refused. */
import { handActProblem } from "./hand-act.ts";
import type { RowComment } from "./latest-brief.types.ts";
import { parseChairmanOptions } from "./options-block.ts";
import type { BriefReading, ProcedureCheck } from "./read-brief.types.ts";
import { readBriefLines, refusalReason, requiredOptionLabels, requiredPlainLabels } from "./required-lines.ts";
import { readWalk } from "./steps.ts";

export function readBrief(brief: RowComment): BriefReading {
  const { options, problem } = parseChairmanOptions(brief.body);
  const { walk, problem: stepsProblem } = readWalk(brief.body);
  const isOffersOptions = options.length > 0 || problem !== null;
  const { lines, missing } = readBriefLines(brief.body, isOffersOptions ? requiredOptionLabels() : requiredPlainLabels());
  if (missing.length > 0) return { refusal: refusalReason(brief, missing) };
  const refusal = procedureRefusal(brief.body, { walk, options, stepsProblem });
  return refusal === null ? { options, problem, walk, lines } : { refusal };
}

function procedureRefusal(body: string, { walk, options, stepsProblem }: ProcedureCheck): string | null {
  const refused = stepsProblem ?? (walk !== null && options.length > 0 ? "steps: a brief is a procedure or a choice, not both" : null);
  if (refused !== null) return `alert not sent: ${refused}`;
  return handActProblem(body, walk);
}
