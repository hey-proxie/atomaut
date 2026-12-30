/** The frames that read a JSX element and its tags, in a `.tsx` or `.jsx` file. */
import type { ElementFrame, Frame, TagFrame } from "../blank-comments.types.ts";
import { codeFrame, moveTo, returnFrom } from "./frame-stack.ts";
import type { Scan } from "./scan.ts";
import { endOfAttributeString, endOfElementOpener, endOfJsxText, endOfTagName, endOfTagStart } from "./token-patterns.ts";

/** The next piece of the element `frame` on top of `stack`, in `scan`: its next tag, its next `{…}` of code, its next JSX text, or its end, which is a failure where something is left open. */
export function advanceElement(scan: Scan, stack: Frame[], frame: ElementFrame): void {
  const { text } = scan;
  if (frame.open === null) return endElement(scan, stack, frame);
  if (frame.end >= text.length) return failElement(scan, stack);
  if (text[frame.end] === "<") stack.push({ kind: "tag", at: frame.end, end: frame.end + 1, previous: "", waitingFor: null });
  else if (text[frame.end] === "{") stack.push(codeFrame({ from: frame.end + 1, jsx: true, lowestDepth: 0 }));
  else readJsxText(scan, stack);
}

/** The JSX text of the element on top of `stack`, in `scan`, from its end, which holds no comment, string or template; where there is none, the element is none. */
function readJsxText(scan: Scan, stack: Frame[]): void {
  const frame = stack.at(-1);
  if (frame?.kind !== "element") return;
  const end = endOfJsxText(scan.text, frame.end);
  if (end > frame.end) frame.end = end;
  else failElement(scan, stack);
}

/** The element `frame` on top of `stack` is read to its end in `scan`: its comments stay recorded. */
function endElement(scan: Scan, stack: Frame[], frame: ElementFrame): void {
  scan.restoreParentheses(frame.savedParentheses);
  returnFrom(scan, stack, frame.end);
}

/**
 * The element on top of `stack`, or the tag it is reading, is no element in `scan`: what it recorded is dropped, and it returns its own `<`, which its caller reads as a punctuator. Every `<` of an
 * element still open now, read with no `(` open, is no element either: an attempt from it reads the same text with the same elements open above it, and fails where this one does (A11-690).
 */
function failElement(scan: Scan, stack: Frame[]): void {
  if (stack.at(-1)?.kind === "tag") stack.pop();
  const element = stack.at(-1) as ElementFrame;
  scan.dropCommentsTo(element.commentsMark);
  scan.restoreParentheses(element.savedParentheses);
  scan.notElements.add(element.at);
  for (let open = element.open; open !== null; open = open.outer) if (open.clean) scan.notElements.add(open.at);
  returnFrom(scan, stack, element.at);
}

/** The next piece of the tag `frame` on top of `stack`, in `scan`: its next token, or its end at the `>`, which opens, closes or leaves open the element beneath it. */
export function advanceTag(scan: Scan, stack: Frame[], frame: TagFrame): void {
  const { text } = scan;
  if (frame.end >= text.length) return failElement(scan, stack);
  if (text[frame.end] === ">") return endTag(scan, stack, frame);
  readTagToken(scan, stack);
}

/** The tag `frame`, on top of `stack` in `scan`, ends at its `>`. TypeScript closes only the innermost open element, and only by its own name. */
function endTag(scan: Scan, stack: Frame[], frame: TagFrame): void {
  const element = stack.at(-2) as ElementFrame;
  const name = tagName(scan.text, frame.at);
  if (scan.text[frame.at + 1] !== "/") element.open = frame.previous === "/" ? element.open : { name, outer: element.open, at: frame.at, clean: scan.openParentheses.length === 0 };
  else if (element.open?.name === name) element.open = element.open.outer;
  else return failElement(scan, stack);
  returnFrom(scan, stack, frame.end + 1);
}

/** The name the tag at `at` in `text` gives. */
function tagName(text: string, at: number): string {
  const from = endOfTagStart(text, at);
  return text.slice(from, endOfTagName(text, from));
}

/** The step over the token at the end of the tag on top of `stack`, in `scan`, given the token before it. A comment there is one, as it is in code. Braces and an element or type arguments are pushed as frames. */
function readTagToken(scan: Scan, stack: Frame[]): void {
  const frame = stack.at(-1);
  if (frame?.kind !== "tag") return;
  const at = frame.end;
  const char = scan.text[at];
  const commentEnd = char === "/" ? scan.endOfComment(at) : at;
  if (/\s/.test(char)) frame.end = at + 1;
  else if (commentEnd > at) frame.end = scan.record([at, commentEnd]);
  else if (char === "{") pushBraces(stack, at);
  else if (char === "<") readAngleInTag(scan, stack, at);
  else moveTo(stack, { end: Math.max(endOfAttributeString(scan.text, at), at + 1), previous: char });
}

function pushBraces(stack: Frame[], at: number): void {
  const frame = stack.at(-1);
  if (frame?.kind !== "tag") return;
  frame.waitingFor = "braces";
  stack.push(codeFrame({ from: at + 1, jsx: true, lowestDepth: 0 }));
}

/** What the `<` at `at`, in the tag on top of `stack`, starts in `scan`: after `=` an element given as an attribute's value (`a=<b/>`), else the tag's type arguments (`<Select<string>`), which are types, read as code with no element in it. */
function readAngleInTag(scan: Scan, stack: Frame[], at: number): void {
  const frame = stack.at(-1);
  if (frame?.kind !== "tag") return;
  if (frame.previous !== "=") {
    frame.waitingFor = "types";
    stack.push(codeFrame({ from: at, jsx: false, lowestDepth: 0, types: true }));
  } else if (canStartElement(scan, at)) {
    frame.waitingFor = "value";
    pushElement(scan, stack, at);
  } else moveTo(stack, { end: scan.text.length, previous: ">" });
}

/** Pushes onto `stack`, in `scan`, the element whose `<` is at `at`, and its first tag. The element reads its own comments and parentheses: if it fails, they are dropped and the caller's are as they were. */
export function pushElement(scan: Scan, stack: Frame[], at: number): void {
  const savedParentheses = scan.takeParentheses();
  stack.push({ kind: "element", at, commentsMark: scan.comments.length, savedParentheses, open: null, end: at }, { kind: "tag", at, end: at + 1, previous: "", waitingFor: null });
}

/** Whether the `<` at `at` in `scan` may start a JSX element: it is not one already found to start none, and its text opens one. */
export function canStartElement(scan: Scan, at: number): boolean {
  return !scan.notElements.has(at) && endOfElementOpener(scan.text, at) > at;
}
