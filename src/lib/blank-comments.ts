/**
 * COPIED FROM `@hey-proxie/toolchain/lib/blank-comments` at 0.18.1 (the original came from this file, HEY-81, HEY-88, HEY-99; moved by A11-615, a11ign/toolchain#82): the tick's own copy, so `work-gate.ts`, `work-tick.ts` and `wake.ts` run before any install (ADR 0040, decision 4; agent-org#522).
 * COMPARED IN `src/packaging/bootstrap-copies-match-toolchain.test.ts`: by exported names and by behaviour, against the toolchain version `package.json` declares.
 * CHANGED FROM THE ORIGINAL, for this repository's lint, which carries no suppressions for this file: the state a scan accumulates sits behind one class, `Scan` (`max-classes-per-file`), whose mutator methods stand for the assignments the original makes to the scan's properties (`no-param-reassign`); the functions that move a frame read the top of the stack into a local, and `pushTemplate`, `readAngle` and `readAngleInTag` drop the frame parameter for the same rule and for `max-params`; the type-argument step of `advanceCode` is its own function `advanceTypes`, for `max-block-statements`. The scan is the same scan: the same frames, the same steps, the same answers.
 * ==== end of copy header ====
 *
 * TAKEN FROM agent-org's `src/lib/blank-comments.ts` (HEY-81, HEY-88, HEY-99; A11-615). Its copy there is the tick's own, which runs before any install.
 *
 * module: comments blanked to spaces by a scanner that reads strings, template literals and regex literals (HEY-81)
 *
 * A `/*` or a `//` inside a literal is not a comment. A stripper that cannot tell blanks the code after it, and a guard that reads through it passes on a file it never fully read: one string
 * holding `/*` blanked 190 lines of a test. A regex that skips strings only fails the other way round: a backtick inside a regex literal opens a template literal that was never written, and
 * every real comment up to the next backtick stays. So the previous token decides whether a `/` begins a regex literal: the rule of `@hey-proxie/toolchain/lib/source-text`'s tokenizer, with TypeScript's `!`, JSX's `</`, the `)` of a control statement's head and a block's `}` read as well.
 *
 * WHY `local-import-closure.ts` READS THROUGH THIS MODULE (A11-615): its `localImports` and `importedNamesFor` blanked comments with `stripComments`, one regex that cannot tell a string from code. A `/*` inside a string
 * (`const glob = "agent/*";`) opened a "comment" that ran to the next real block-comment closer, so every import between them was blanked and the walk reported a closure that was too small. `stripComments` keeps its regex and its export:
 * other repositories carry copies of it that are compared by behaviour, so changing it is separate work.
 *
 * WHY NOT `source-text`'s `stripComments`: it removes a block comment's newlines, and callers here read an offset in the result as a line number in the file.
 *
 * JSX IS READ WHEN THE CALLER SAYS THE FILE IS `.tsx` OR `.jsx` (`jsx`, HEY-99): there a quote, a backtick or a `//` in an element's text is text. The text cannot say which file it is from:
 * `<T>(x) => x` and `<any>x` are no elements in a `.ts` file, and TypeScript decides by the extension too.
 *
 * NO IMPORTS: the readers of this module run on a host before any install.
 */

const KEYWORDS_EXPECTING_A_VALUE = new Set(["return", "typeof", "instanceof", "in", "of", "new", "delete", "void", "case", "do", "else", "yield", "await", "throw", "default", "extends"]);
const KEYWORDS_WITH_A_HEAD = new Set(["if", "while", "for", "with"]);
const ENDS_AN_OPERAND = /[$\p{ID_Continue})\]}'"`]$/u;
/** The token a regex literal, a postfix operator or a property name leaves behind: a `/` after it divides. */
const OPERAND = ")";
/** The token the `)` of a control statement's head leaves behind: a statement starts there, so a `/` after it opens a regex literal. */
const STATEMENT_START = ";";
const BRACE_DEPTH_CHANGE: Readonly<Record<string, number>> = { "{": 1, "}": -1 };

const endOfWord = readerOf(/[#$\p{ID_Continue}\u200c\u200d]+/uy);
const endOfLine = readerOf(/[^\n\r\u2028\u2029]*/y);
/** An attribute's value in a JSX tag: it may span lines and has no escapes. One with no closing quote takes the rest of the text, and so leaves its tag unclosed. */
const endOfAttributeString = readerOf(/"[^"]*"?|'[^']*'?/y);
/** The text between the tags and braces of a JSX element. TypeScript refuses a `>` or a `}` there (TS1382, TS1381), so neither is read. */
const endOfJsxText = readerOf(/[^<{}>]*/y);
/** A tag's `<` or `</`, up to the name it gives. */
const endOfTagStart = readerOf(/<\/?\s*/y);
/** The name a JSX tag gives. A fragment's gives none. */
const endOfTagName = readerOf(/[$\p{ID_Continue}.:-]*/uy);
/** A `<` that opens a JSX element or fragment, not the second of `<<`, nor the `<T,`, `<T =` or `<T extends U` of a generic arrow function, which TypeScript reads as one in a `.tsx` file. */
const endOfElementOpener = readerOf(/(?<!<)<(?!\s*(?:const\s+)?[$\p{ID_Continue}]+(?:\s*[,=]|\s+extends(?![$\p{ID_Continue}-])(?!\s*[=>/])))(?=\s*[$_\p{ID_Start}>])/uy);
/** A quoted string; one with no closing quote ends at its line. */
const endOfString = readerOf(/"[^"\\\n\r]*(?:\\(?:\r\n|[\s\S])[^"\\\n\r]*)*"?|'[^'\\\n\r]*(?:\\(?:\r\n|[\s\S])[^'\\\n\r]*)*'?/y);
/** The text of a template literal, up to its closing backtick or its next `${`. */
const endOfTemplateText = readerOf(/[^`\\$]*(?:(?:\\[\s\S]|\$(?!\{))[^`\\$]*)*/y);
const endOfRegexLiteral = readerOf(/\/(?:\\.|\[(?:\\.|[^\]\\\n\r])*\]|[^\\/[\n\r])+\/[a-z]*/y);

/** A comment the scan found: the index it starts at and the index after it ends, both in the text. */
type Comment = [start: number, end: number];

/**
 * The state one scan of a file's text accumulates: the comments it found, the `(` still open in the code read,
 * the `<` found to start no JSX element, and the index a search for a block comment's closer stopped at, so a
 * later `/*` does not search to the end of the text again.
 */
class Scan {
  readonly text: string;
  #comments: Comment[] = [];
  #parentheses: boolean[] = [];
  #notElements = new Set<number>();
  #noCloserFrom = Infinity;

  /** One scan of the file's `text`, with nothing found in it yet. */
  constructor(text: string) {
    this.text = text;
  }

  /**
   * The index after the comment that starts at `at` in the text, or `at` itself where none does. A `/*` with no
   * closer starts none: in a file that compiles it is the inside of something read wrongly (a regex taken for a
   * division, JSX text), and blanking from it would hide the rest of the file. That none follows is remembered,
   * so the next `/*` does not search to the end of the text again.
   */
  endOfComment(at: number): number {
    const { text } = this;
    if (text[at + 1] === "/") return endOfLine(text, at);
    if (text[at + 1] !== "*" || at + 2 >= this.#noCloserFrom) return at;
    const closer = text.indexOf("*/", at + 2);
    if (closer === -1) this.#noCloserFrom = at + 2;
    return closer === -1 ? at : closer + 2;
  }

  /** Adds `comment` to those the scan found, and returns the index after it. */
  record(comment: Comment): number {
    this.#comments.push(comment);
    return comment[1];
  }

  /** Drops the comments recorded at or after `mark`, as a failed element drops what it read. */
  dropCommentsTo(mark: number): void {
    this.#comments.length = mark;
  }

  /** Hands out the parentheses open in the code read so far, and starts a fresh set for the element read behind them. */
  takeParentheses(): boolean[] {
    const saved = this.#parentheses;
    this.#parentheses = [];
    return saved;
  }

  /** Puts back the `saved` parentheses an element set aside, as the element ends or fails. */
  restoreParentheses(saved: boolean[]): void {
    this.#parentheses = saved;
  }

  /** The comments found, in the order the scan found them. */
  get comments(): Comment[] { return this.#comments; }

  /** The `(` still open in the code read, each one `true` where it opened the head of a control statement. */
  get openParentheses(): boolean[] { return this.#parentheses; }

  /** The `<` found to start no JSX element. */
  get notElements(): Set<number> { return this.#notElements; }
}

/** Where the next token starts, and the last token that was not space or a comment. */
type Step = Readonly<{ end: number; previous: string }>;
/**
 * The elements open somewhere in a JSX element, the innermost first, each with the index of its `<`. `clean` says no `(` was open in the attempt when its tag was read: only then does an attempt
 * that starts at its `<`, with no `(` open, read what follows as this one did.
 */
type Open = Readonly<{ name: string; outer: Open; at: number; clean: boolean }> | null;

/**
 * THE SCAN IS ONE LOOP OVER A STACK OF FRAMES, NEVER A RECURSION (A11-690): a `${` or a `<a>{` 20,000 deep costs memory, not stack, and used to throw a RangeError at 3,000 to 5,000. Where a reader
 * once called another, the loop pushes a frame; where it returned, the frame is popped and its end index goes to the frame beneath. A frame that is not on top waits for what it pushed.
 * - `code`: code read token by token, from the start of the text, from a `${` or from the `{` of a JSX element. It ends below `lowestDepth` braces, or at the end of the text.
 *   With `types` set it reads the type arguments of a tag instead: no element in it, and it ends where every `<` it opened is closed.
 * - `template`: a template literal, up to its closing backtick; each `${…}` in it is a `code` frame.
 * - `element`: a JSX element, from its `<` until nothing is open. If it fails, what it recorded is undone and its own `<` is its result.
 * - `tag`: one opening, closing or self-closing tag of an element.
 */
type CodeFrame = {
  readonly kind: "code";
  readonly jsx: boolean;
  readonly types: boolean;
  readonly lowestDepth: number;
  depth: number;
  open: number;
  started: boolean;
  end: number;
  previous: string;
  /** What this frame waits for from the frame above: a template, or an element read where an expression may start (its `<` is `waitingAt`). */
  waitingFor: "template" | "element" | null;
  waitingAt: number;
};
type TemplateFrame = { readonly kind: "template"; readonly jsx: boolean; end: number };
type ElementFrame = { readonly kind: "element"; readonly at: number; readonly commentsMark: number; readonly savedParentheses: boolean[]; open: Open; end: number };
type TagFrame = { readonly kind: "tag"; readonly at: number; end: number; previous: string; waitingFor: "braces" | "types" | "value" | null };
type Frame = CodeFrame | TemplateFrame | ElementFrame | TagFrame;

/** The last text blanked, with its answer. A walk asks for one file's imports and then for the names each binds, so one text arrives several times in a row (HEY-88). */
let lastBlanking = { text: "", jsx: false, blanked: "" };

/** Whether the file at `path` is one TypeScript reads JSX in, by its extension: what `jsx` asks of a caller that has a path. */
export function isJsxFile(path: string): boolean {
  return /\.[jt]sx$/.test(path);
}

/**
 * `text` with each comment turned to spaces and its line breaks kept, so every offset and line number is the file's own. A `#!` line is left as written.
 * `jsx` says that `text` is a `.tsx` or `.jsx` file's.
 */
export function blankComments(text: string, { jsx = false }: Readonly<{ jsx?: boolean }> = {}): string {
  if (text !== lastBlanking.text || jsx !== lastBlanking.jsx) lastBlanking = { text, jsx, blanked: scanAndBlank(text, { jsx }) };
  return lastBlanking.blanked;
}

function scanAndBlank(text: string, { jsx }: { jsx: boolean }): string {
  const scan = new Scan(text);
  const stack: Frame[] = [codeFrame({ from: text.startsWith("#!") ? endOfLine(text, 0) : 0, jsx, lowestDepth: -Infinity })];
  while (stack.length > 0) advance(scan, stack);
  return blankRanges(scan);
}

/** The `text` of `scan` with each of its `comments` blanked. */
function blankRanges(scan: Scan): string {
  const { text, comments } = scan;
  const before = comments.map(([start], index) => text.slice(comments[index - 1]?.[1] ?? 0, start) + spacesFor(text.slice(...comments[index])));
  return before.join("") + text.slice(comments.at(-1)?.[1] ?? 0);
}

function spacesFor(comment: string): string {
  return comment.replace(/[^\n\r\u2028\u2029]+/g, (run) => " ".repeat(run.length));
}

/** A frame reading code from `from` in a `jsx` file's: until the braces open since then fall below `lowestDepth`, or, as `types`, until the `<` at `from` is closed. */
function codeFrame({ from, jsx, lowestDepth, types = false }: { from: number; jsx: boolean; lowestDepth: number; types?: boolean }): CodeFrame {
  return { kind: "code", jsx, types, lowestDepth, depth: 0, open: 0, started: false, end: from, previous: "", waitingFor: null, waitingAt: 0 };
}

/** The next piece of work of the frame on top of `stack`, in `scan`. */
function advance(scan: Scan, stack: Frame[]): void {
  const frame = stack.at(-1);
  if (frame === undefined) return;
  if (frame.kind === "code") advanceCode(scan, stack);
  else if (frame.kind === "template") advanceTemplate(scan, stack, frame);
  else if (frame.kind === "element") advanceElement(scan, stack, frame);
  else advanceTag(scan, stack, frame);
}

/**
 * Reads one token of the code on top of `stack` in `scan`, or ends it: below `lowestDepth` braces or at the end of the text, where the `}` that takes the braces open since the frame began
 * below `lowestDepth` (at 0, the one closing a template's `${`) is read first. A frame of type arguments ends when every `<` it opened is closed.
 */
function advanceCode(scan: Scan, stack: Frame[]): void {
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

/** Ends the frame on top of `stack` in `scan`, and gives the frame beneath it `end`, the index after what the frame read. */
function returnFrom(scan: Scan, stack: Frame[], end: number): void {
  stack.pop();
  const waiting = stack.at(-1);
  if (waiting === undefined) return;
  if (waiting.kind === "code") resumeCode(scan, stack, end);
  else if (waiting.kind === "template") waiting.end = endOfTemplateText(scan.text, end);
  else if (waiting.kind === "element") waiting.end = end;
  else resumeTag(scan, stack, end);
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

function moveTo(stack: Frame[], step: Step): void {
  const frame = stack.at(-1);
  if (frame?.kind === "code" || frame?.kind === "tag") {
    frame.end = step.end;
    frame.previous = step.previous;
  }
}

/** The code on top of `stack` goes on in `scan` after the template, or the element, that its token began, to `end`. An element that is none is read as the punctuator it begins with. */
function resumeCode(scan: Scan, stack: Frame[], end: number): void {
  const frame = stack.at(-1);
  if (frame?.kind !== "code") return;
  if (frame.waitingFor === "template") moveTo(stack, { end, previous: "`" });
  else moveTo(stack, end > frame.waitingAt ? { end, previous: OPERAND } : readWordOrPunctuator(scan.text, frame.waitingAt, frame.previous));
  frame.waitingFor = null;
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
function advanceTemplate(scan: Scan, stack: Frame[], frame: TemplateFrame): void {
  if (scan.text.startsWith("${", frame.end)) stack.push(codeFrame({ from: frame.end + 2, jsx: frame.jsx, lowestDepth: 0 }));
  else returnFrom(scan, stack, Math.min(frame.end + 1, scan.text.length));
}

/** The step over the parenthesis at `at` in `scan`, after the token `previous`. */
function readParenthesis(scan: Scan, at: number, previous: string): Step {
  if (scan.text[at] === ")") return { end: at + 1, previous: scan.openParentheses.pop() ? STATEMENT_START : ")" };
  scan.openParentheses.push(KEYWORDS_WITH_A_HEAD.has(previous));
  return { end: at + 1, previous: "(" };
}

/**
 * The `/` at `at` in `scan`, after the token `previous`: a comment, which is recorded, a regex literal, or a division sign.
 */
function readSlash(scan: Scan, at: number, previous: string): Step {
  const { text } = scan;
  const commentEnd = scan.endOfComment(at);
  if (commentEnd > at) return { end: scan.record([at, commentEnd]), previous };
  const end = mayBeginRegex(text, at, previous) ? endOfRegexLiteral(text, at) : at;
  return end > at ? { end, previous: OPERAND } : { end: at + 1, previous: "/" };
}

/** Whether the `/` at `at` in `text` may open a regex literal after the token `previous`. `</` closes a JSX tag: nothing compares a value with a regex literal. */
function mayBeginRegex(text: string, at: number, previous: string): boolean {
  return text[at - 1] !== "<" && (!endsAnOperand(previous) || followsABlock(text, at, previous));
}

/** Whether the `/` at `at` in `text` starts its line after a `}` (`previous`): there it follows a block far more often than it divides a value. `/>` closes a JSX tag. */
function followsABlock(text: string, at: number, previous: string): boolean {
  return previous === "}" && text[at + 1] !== ">" && startsItsLine(text, at);
}

/** Whether the `/` at `at` in `text` starts its line: only whitespace is written before it on that line. It reads back over that whitespace and no further, so a long line costs nothing (A11-690). */
function startsItsLine(text: string, at: number): boolean {
  for (let index = at - 1; index >= 0; index--) {
    if (text[index] === "\n") return true;
    if (!/\s/.test(text[index])) return false;
  }
  return true;
}

/** The step over the word or punctuator at `at` in `text`, after the token `previous`. A keyword after a `.` is a property's name, so it is an operand like any other name. */
function readWordOrPunctuator(text: string, at: number, previous: string): Step {
  const end = endOfWord(text, at);
  if (end > at) return { end, previous: previous === "." ? OPERAND : text.slice(at, end) };
  if (text.startsWith("++", at) || text.startsWith("--", at)) return { end: at + 2, previous: OPERAND };
  if (text.startsWith("...", at)) return { end: at + 3, previous: "..." };
  return { end: at + 1, previous: isNonNullAssertion(text, at, previous) ? previous : text[at] };
}

/** Whether `at` in `text` is TypeScript's postfix `!`, written against its operand (`previous`): what follows it reads as what follows the operand. */
function isNonNullAssertion(text: string, at: number, previous: string): boolean {
  return text[at] === "!" && text[at + 1] !== "=" && !/\s/.test(text[at - 1] ?? " ") && endsAnOperand(previous);
}

function endsAnOperand(token: string): boolean {
  return !KEYWORDS_EXPECTING_A_VALUE.has(token) && ENDS_AN_OPERAND.test(token);
}

/**
 * The `<` at `at` in `scan`, a JSX file's, on the code frame on top of `stack`: a whole element where an expression may start, which is pushed as a frame, else a punctuator.
 * A `<` whose element is not closed by its own name is none, as in the generic function type `<T>(x: T) => T`: what was read of it is dropped, and it is read as code.
 */
function readAngle(scan: Scan, stack: Frame[], at: number): void {
  const frame = stack.at(-1);
  if (frame?.kind !== "code") return;
  if (endsAnOperand(frame.previous) || !mayStartElement(scan, at)) return moveTo(stack, readWordOrPunctuator(scan.text, at, frame.previous));
  frame.waitingFor = "element";
  frame.waitingAt = at;
  pushElement(scan, stack, at);
}

/** Whether the `<` at `at` in `scan` may start a JSX element: it is not one already found to start none, and its text opens one. */
function mayStartElement(scan: Scan, at: number): boolean {
  return !scan.notElements.has(at) && endOfElementOpener(scan.text, at) > at;
}

/** Pushes onto `stack`, in `scan`, the element whose `<` is at `at`, and its first tag. The element reads its own comments and parentheses: if it fails, they are dropped and the caller's are as they were. */
function pushElement(scan: Scan, stack: Frame[], at: number): void {
  const savedParentheses = scan.takeParentheses();
  stack.push({ kind: "element", at, commentsMark: scan.comments.length, savedParentheses, open: null, end: at });
  stack.push({ kind: "tag", at, end: at + 1, previous: "", waitingFor: null });
}

/** The next piece of the element `frame` on top of `stack`, in `scan`: its next tag, its next `{…}` of code, its next JSX text, or its end, which is a failure where something is left open. */
function advanceElement(scan: Scan, stack: Frame[], frame: ElementFrame): void {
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
function advanceTag(scan: Scan, stack: Frame[], frame: TagFrame): void {
  const { text } = scan;
  if (frame.end >= text.length) return failElement(scan, stack);
  if (text[frame.end] === ">") return endTag(scan, stack, frame);
  readTagToken(scan, stack);
}

/** The tag `frame`, on top of `stack` in `scan`, ends at its `>`. TypeScript closes only the innermost open element, and only by its own name. */
function endTag(scan: Scan, stack: Frame[], frame: TagFrame): void {
  const element = stack[stack.length - 2] as ElementFrame;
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
  } else if (mayStartElement(scan, at)) {
    frame.waitingFor = "value";
    pushElement(scan, stack, at);
  } else moveTo(stack, { end: scan.text.length, previous: ">" });
}

/** What the character at `at` in the type written in `text` does to the number of open `<`. The `>` of `=>` closes none. */
function angleChange(text: string, at: number): number {
  if (text[at] === "<") return 1;
  return text[at] === ">" && text[at - 1] !== "=" ? -1 : 0;
}

/** A reader of the sticky `pattern`: the index after its match at `at` in `text`, or `at` itself where it does not match there. */
function readerOf(pattern: RegExp): (text: string, at: number) => number {
  const sticky = new RegExp(pattern);
  return (text, at) => {
    sticky.lastIndex = at;
    return sticky.test(text) ? sticky.lastIndex : at;
  };
}