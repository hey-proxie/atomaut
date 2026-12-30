/** A procedure brief: its `Steps:` list and the `Verify:` check of each step. */
import { parsePlaceholders } from "../../placeholders.ts";
import { briefLinePattern, plainLine } from "./brief-lines.ts";
import type { Step, StepLineOutcome, StepsReading, VerifyReading, WalkReading } from "./steps.types.ts";

const STEPS_HEADER = /^[ \t]*(?:[-*>][ \t]+)?(?:\*\*|__)?Steps(?:\*\*|__)?[ \t]*:(?:\*\*|__)?[ \t]*$/im;
const STEP_ITEM = /^[ \t]*(?:\d+[.)]|[-*])[ \t]+(\S.*)$/;
const VERIFY_LINE = /^[ \t]*(?:[-*>][ \t]+)?(?:\*\*|__)?Verify(?:\*\*|__)?[ \t]*:[ \t]*(?:\*\*|__)?[ \t]*(\S.*)$/i;
const VERIFY_BODY = /^(\{\{[^{}]+\}\})[ \t]+(is|contains)[ \t]+(\S.*)$/i;
const MAX_STEPS = 12;

/**
 * `text`: the brief's whole comment
 * Returns: `walk` is null for a brief that is not a procedure; `problem` says why a procedure could not be read, and begins `steps:` so it names itself
 */
export function readWalk(text: string): WalkReading {
  const { steps, problem } = parseSteps(text);
  if (problem !== null) return { walk: null, problem: `steps: ${problem}` };
  if (steps.length === 0) return { walk: null, problem: null };
  const unblocks = briefLinePattern("Unblocks").exec(text)?.[1];
  return { walk: { steps, unblocks: unblocks === undefined ? "" : plainLine(unblocks) }, problem: null };
}

/**
 * The `Steps:` list of a brief: numbered (or bulleted) items under the header, each optionally followed by a `Verify:` line, and indented lines continuing an item. The list ends at the
 * first line that is none of these (`Unblocks:`). **ALL OR NOTHING, as the options block is:** one step that cannot be read yields no steps and a reason, because a walk missing the step the
 * chairman needed is a quieter wrong than none. Absent is not malformed.
 * `body`: the whole comment
 */
export function parseSteps(body: string): StepsReading {
  const header = STEPS_HEADER.exec(body);
  if (header === null) return { steps: [], problem: null };
  const steps: Step[] = [];
  const unreadable = readStepList(body.slice(header.index + header[0].length).split(/\r?\n/), steps);
  if (unreadable !== null) return { steps: [], problem: unreadable };
  if (steps.length === 0) return { steps: [], problem: "the Steps: line has no step under it" };
  if (steps.length > MAX_STEPS) return { steps: [], problem: `${steps.length} steps; a walk-through has at most ${MAX_STEPS}` };
  return { steps, problem: null };
}

/** Fills `steps` from `lines` until the list ends; returns why a line cannot be read, or null. */
function readStepList(lines: string[], steps: Step[]): string | null {
  const candidates = lines.filter((candidate) => candidate.trim() !== "");
  for (const line of candidates) {
    const outcome = readStepLine(line, steps);
    if (outcome !== "taken") return outcome === "end" ? null : outcome.problem;
  }
  return null;
}

function readStepLine(line: string, steps: Step[]): StepLineOutcome {
  const verifyText = VERIFY_LINE.exec(line)?.[1];
  if (verifyText !== undefined && steps.length > 0) return attachVerify(verifyText, steps);
  const item = STEP_ITEM.exec(line)?.[1];
  if (item === undefined) return continueStep(line, steps);
  steps.push({ text: plainLine(item), verify: null });
  return "taken";
}

function attachVerify(verifyText: string, steps: Step[]): StepLineOutcome {
  const last = steps.at(-1) as Step;
  const { verify, problem } = parseVerify(verifyText);
  if (verify === null || last.verify !== null) return { problem: problem ?? `step ${steps.length} has two Verify lines` };
  last.verify = verify;
  return "taken";
}

function continueStep(line: string, steps: Step[]): StepLineOutcome {
  if (!/^[ \t]/.test(line) || steps.length === 0) return "end";
  const last = steps.at(-1) as Step;
  last.text = plainLine(`${last.text} ${line}`);
  return "taken";
}

/**
 * Returns the `Verify:` line's text read as a check, or why it is not one. Markup around a value is not part of it, as in every other brief line.
 * @param text the text after `Verify:`
 */
function parseVerify(text: string): VerifyReading {
  const found = VERIFY_BODY.exec(text.replaceAll(/\*\*|__|`/g, "").trim());
  if (found === null) return { verify: null, problem: `"Verify: ${text}" is not "{{placeholder}} is|contains <value>"` };
  const [, read, compare, expected] = found;
  const { placeholders, problems } = parsePlaceholders(read);
  if (problems.length > 0 || placeholders.length !== 1) return { verify: null, problem: `Verify ${read} is not a placeholder of the checked-facts vocabulary` };
  return { verify: { read, compare: compare.toLowerCase() as "is" | "contains", expected: expected.trim() }, problem: null };
}
