/** The stack of frames a scan works through: a new code frame, the step a frame takes, and what the frame beneath does when the one above it ends. */
import type { CodeFrame, CodeFrameInput, Frame, Step } from "../blank-comments.types.ts";
import { OPERAND, readWordOrPunctuator } from "./code-tokens.ts";
import type { Scan } from "./scan.ts";
import { endOfTemplateText } from "./token-patterns.ts";

/** A frame reading code from `from` in a `jsx` file's: until the braces open since then fall below `lowestDepth`, or, as `types`, until the `<` at `from` is closed. */
export function codeFrame({ from, jsx, lowestDepth, types = false }: CodeFrameInput): CodeFrame {
  return { kind: "code", jsx, types, lowestDepth, depth: 0, open: 0, started: false, end: from, previous: "", waitingFor: null, waitingAt: 0 };
}

/** Ends the frame on top of `stack` in `scan`, and gives the frame beneath it `end`, the index after what the frame read. */
export function returnFrom(scan: Scan, stack: Frame[], end: number): void {
  stack.pop();
  const waiting = stack.at(-1);
  if (waiting === undefined) return;
  switch (waiting.kind) {
    case "code": { resumeCode(scan, stack, end); break; }
    case "template": { waiting.end = endOfTemplateText(scan.text, end); break; }
    case "element": { waiting.end = end; break; }
    default: { resumeTag(scan, stack, end); }
  }
}

/** The tag on top of `stack` goes on in `scan` after the braces, the type arguments or the element as an attribute's value that it began, to `end`. An element that is none ends the tag, and so the element. */
function resumeTag(scan: Scan, stack: Frame[], end: number): void {
  const frame = stack.at(-1);
  if (frame?.kind !== "tag") return;
  if (frame.waitingFor === "braces") moveTo(stack, { end, previous: "}" });
  else if (frame.waitingFor === "types") moveTo(stack, { end, previous: ">" });
  else moveTo(stack, { end: end > frame.end ? end : scan.text.length, previous: ">" });
  frame.waitingFor = null;
}

export function moveTo(stack: Frame[], step: Step): void {
  const frame = stack.at(-1);
  if (!(frame?.kind === "code" || frame?.kind === "tag")) {
    return;
  }

  frame.end = step.end;
  frame.previous = step.previous;
}

/** The code on top of `stack` goes on in `scan` after the template, or the element, that its token began, to `end`. An element that is none is read as the punctuator it begins with. */
function resumeCode(scan: Scan, stack: Frame[], end: number): void {
  const frame = stack.at(-1);
  if (frame?.kind !== "code") return;
  if (frame.waitingFor === "template") moveTo(stack, { end, previous: "`" });
  else moveTo(stack, end > frame.waitingAt ? { end, previous: OPERAND } : readWordOrPunctuator(scan.text, frame.waitingAt, frame.previous));
  frame.waitingFor = null;
}
