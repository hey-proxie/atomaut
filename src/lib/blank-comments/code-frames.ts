/** The frames that read code, type arguments and template literals. */
import type { CodeFrame, Frame, TemplateFrame } from "../blank-comments.types.ts";
import { doesEndAnOperand, readParenthesis, readSlash, readWordOrPunctuator } from "./code-tokens.ts";
import { codeFrame, moveTo, returnFrom } from "./frame-stack.ts";
import { canStartElement, pushElement } from "./jsx-frames.ts";
import type { Scan } from "./scan.ts";
import { endOfString, endOfTemplateText } from "./token-patterns.ts";

const BRACE_DEPTH_CHANGE: Readonly<Record<string, number>> = { "{": 1, "}": -1 };

/**
 * Reads one token of the code on top of `stack` in `scan`, or ends it: below `lowestDepth` braces or at the end of the text, where the `}` that takes the braces open since the frame began
 * below `lowestDepth` (at 0, the one closing a template's `${`) is read first. A frame of type arguments ends when every `<` it opened is closed.
 */
export function advanceCode(scan: Scan, stack: Frame[]): void {
  const frame = stack.at(-1);
  if (frame?.kind !== "code") return;
  const { text } = scan;
  if (frame.types) advanceTypes(scan, stack);
  else {
    if (!(frame.depth >= frame.lowestDepth && frame.end < text.length)) return returnFrom(scan, stack, frame.end);
    frame.depth += BRACE_DEPTH_CHANGE[text[frame.end]] ?? 0;
  }
  readToken(scan, stack, frame);
}

/** The step of the type-argument frame on top of `stack` in `scan`: it ends when every `<` it opened is closed and read, and until then counts the `<` and `>` at its end. */
function advanceTypes(scan: Scan, stack: Frame[]): void {
  const frame = stack.at(-1);
  if (frame?.kind !== "code" || !frame.types) return;
  const { text } = scan;
  if (frame.started && !(frame.open > 0 && frame.end < text.length)) return returnFrom(scan, stack, frame.end);
  frame.started = true;
  frame.open += angleChange(text, frame.end);
}

/** The step over the token of `scan` that starts where `frame` ended on top of `stack`, given the token before it (`frame.previous`). A template, or an element, is pushed as a frame. */
function readToken(scan: Scan, stack: Frame[], frame: CodeFrame): void {
  const { text } = scan;
  const { end: at, previous } = frame;
  const char = text[at];
  if (/\s/.test(char)) moveTo(stack, { end: at + 1, previous });
  else if (char === "/") moveTo(stack, readSlash(scan, at, previous));
  else if (char === "\"" || char === "'") moveTo(stack, { end: endOfString(text, at), previous: char });
  else if (char === "`") pushTemplate(scan, stack, at);
  else if (char === "(" || char === ")") moveTo(stack, readParenthesis(scan, at, previous));
  else if (char === "<" && frame.jsx) readAngle(scan, stack, at);
  else moveTo(stack, readWordOrPunctuator(text, at, previous));
}

/** Pushes onto `stack`, in `scan`, the template literal at `at`, which the code frame waits for. */
function pushTemplate(scan: Scan, stack: Frame[], at: number): void {
  const frame = stack.at(-1);
  if (frame?.kind !== "code") return;
  frame.waitingFor = "template";
  stack.push({ kind: "template", jsx: frame.jsx, end: endOfTemplateText(scan.text, at + 1) });
}

/** The next piece of the template literal `frame`, on top of `stack` in `scan`: the code of its next `${…}`, which is pushed, or its end at the closing backtick. */
export function advanceTemplate(scan: Scan, stack: Frame[], frame: TemplateFrame): void {
  if (scan.text.startsWith("${", frame.end)) stack.push(codeFrame({ from: frame.end + 2, jsx: frame.jsx, lowestDepth: 0 }));
  else returnFrom(scan, stack, Math.min(frame.end + 1, scan.text.length));
}

/**
 * The `<` at `at` in `scan`, a JSX file's, on the code frame on top of `stack`: a whole element where an expression may start, which is pushed as a frame, else a punctuator.
 * A `<` whose element is not closed by its own name is none, as in the generic function type `<T>(x: T) => T`: what was read of it is dropped, and it is read as code.
 */
function readAngle(scan: Scan, stack: Frame[], at: number): void {
  const frame = stack.at(-1);
  if (frame?.kind !== "code") return;
  if (doesEndAnOperand(frame.previous) || !canStartElement(scan, at)) return moveTo(stack, readWordOrPunctuator(scan.text, at, frame.previous));
  frame.waitingFor = "element";
  frame.waitingAt = at;
  pushElement(scan, stack, at);
}

/** What the character at `at` in the type written in `text` does to the number of open `<`. The `>` of `=>` closes none. */
function angleChange(text: string, at: number): number {
  if (text[at] === "<") return 1;
  return text[at] === ">" && text[at - 1] !== "=" ? -1 : 0;
}
