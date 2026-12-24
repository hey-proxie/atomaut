// @ts-check

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const STEP_HEADING = /^step\s+(\d{1,2})\b/i;
const STEPS_SECTION = /^(?:the\s+)?steps\b/i;
const FENCE = /^\s*(```|~~~)/;
const LIST_ITEM = /^\s*(\d{1,2})[.)]\s/;
const TABLE_ROW = /^\s*\|\s*\**(\d{1,2})\**(?:[.)]\s|\s*\|)/;

/**
 * The highest step number a plan numbers, or 0 when it numbers none. Lines inside a code fence are not read. PURE.
 * The board reads this count when a partial pull request merged and its `Partial:` line did not say `of <M>`, because a plan with steps ships one pull request for each.
 * @param markdown the plan's text, as read from its file
 */
export function planStepCount(markdown: string): number {
  let scan: PlanScan = { highest: 0, stepsLevel: null, fenced: false };
  for (const line of markdown.split("\n")) scan = scanPlanLine(line, scan);
  return scan.highest;
}

type PlanScan = { highest: number; stepsLevel: number | null; fenced: boolean };

function scanPlanLine(line: string, scan: PlanScan): PlanScan {
  if (FENCE.test(line)) return { ...scan, fenced: !scan.fenced };
  if (scan.fenced) return scan;
  const heading = HEADING.exec(line);
  if (heading !== null) return { ...scan, ...noteHeading(heading, scan.stepsLevel, scan.highest) };
  if (scan.stepsLevel === null) return scan;
  const item = LIST_ITEM.exec(line) ?? TABLE_ROW.exec(line);
  if (item === null) return scan;
  return { ...scan, highest: Math.max(scan.highest, Number(item[1])) };
}

function noteHeading(heading: RegExpExecArray, stepsLevel: number | null, highest: number): { highest: number; stepsLevel: number | null } {
  const [level, text] = [heading[1].length, heading[2]];
  const next = stepsLevel !== null && level <= stepsLevel ? null : stepsLevel;
  const numbered = STEP_HEADING.exec(text);
  if (numbered !== null) return { highest: Math.max(highest, Number(numbered[1])), stepsLevel: next };
  if (STEPS_SECTION.test(text)) return { highest, stepsLevel: level };
  return { highest, stepsLevel: next };
}
