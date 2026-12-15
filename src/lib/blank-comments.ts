/**
 * module: comments blanked to spaces by a scanner that reads strings, template literals and regex literals (HEY-81)
 *
 * A `/*` or a `//` inside a literal is not a comment. A stripper that cannot tell blanks the code after it, and a guard that reads through it passes on a file it never fully read: one string
 * holding `/*` blanked 190 lines of a test. A regex that skips strings only fails the other way round: a backtick inside a regex literal opens a template literal that was never written, and
 * every real comment up to the next backtick stays. So the previous token decides whether a `/` begins a regex literal: the rule of `@a11ign/toolchain/lib/source-text`'s tokenizer, with TypeScript's `!`, JSX's `</`, the `)` of a control statement's head and a block's `}` read as well.
 *
 * WHY NOT `local-import-closure.ts`'s `stripComments`: that file is a copy of the toolchain's, and that export is compared with the toolchain's by behaviour, so it changes there first. The copy's import walk reads through this module (HEY-88).
 * WHY NOT `source-text`'s `stripComments`: it removes a block comment's newlines, and callers here read an offset in the result as a line number in the file.
 *
 * NO IMPORTS: the readers of this module run on a host before any install. JSX TEXT IS NOT READ AS TEXT: a quote or a `//` in it is taken for code.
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
/** A quoted string; one with no closing quote ends at its line. */
const endOfString = readerOf(/"[^"\\\n\r]*(?:\\(?:\r\n|[\s\S])[^"\\\n\r]*)*"?|'[^'\\\n\r]*(?:\\(?:\r\n|[\s\S])[^'\\\n\r]*)*'?/y);
/** The text of a template literal, up to its closing backtick or its next `${`. */
const endOfTemplateText = readerOf(/[^`\\$]*(?:(?:\\[\s\S]|\$(?!\{))[^`\\$]*)*/y);
const endOfRegexLiteral = readerOf(/\/(?:\\.|\[(?:\\.|[^\]\\\n\r])*\]|[^\\/[\n\r])+\/[a-z]*/y);

/** `openParentheses` holds, for each `(` still open, whether it opens the head of a control statement. */
type Scan = Readonly<{ text: string; comments: [start: number, end: number][]; openParentheses: boolean[] }>;
/** Where the next token starts, and the last token that was not space or a comment. */
type Step = Readonly<{ end: number; previous: string }>;

/** The last text blanked, with its answer. A walk asks for one file's imports and then for the names each binds, so one text arrives several times in a row (HEY-88). */
let lastBlanking = { text: "", blanked: "" };

/** `text` with each comment turned to spaces and its line breaks kept, so every offset and line number is the file's own. A `#!` line is left as written. */
export function blankComments(text: string): string {
  if (text !== lastBlanking.text) lastBlanking = { text, blanked: scanAndBlank(text) };
  return lastBlanking.blanked;
}

function scanAndBlank(text: string): string {
  const scan: Scan = { text, comments: [], openParentheses: [] };
  scanCode(scan, text.startsWith("#!") ? endOfLine(text, 0) : 0, { lowestDepth: -Infinity });
  return blankRanges(scan);
}

/** The `text` of a scan with each of its `comments` blanked. */
function blankRanges({ text, comments }: Scan): string {
  const before = comments.map(([start], index) => text.slice(comments[index - 1]?.[1] ?? 0, start) + spacesFor(text.slice(...comments[index])));
  return before.join("") + text.slice(comments.at(-1)?.[1] ?? 0);
}

function spacesFor(comment: string): string {
  return comment.replace(/[^\n\r\u2028\u2029]+/g, (run) => " ".repeat(run.length));
}

/**
 * Records in `scan` the comments from `from` on, and returns the index after where it stopped: the end of the text, or the `}` that takes the braces open since `from`
 * below `lowestDepth`, which at 0 is the one closing a template's `${`.
 */
function scanCode(scan: Scan, from: number, { lowestDepth }: { lowestDepth: number }): number {
  let step: Step = { end: from, previous: "" };
  for (let depth = 0; depth >= lowestDepth && step.end < scan.text.length;) {
    depth += BRACE_DEPTH_CHANGE[scan.text[step.end]] ?? 0;
    step = readToken(scan, step);
  }
  return step.end;
}

/** The step over the token of `scan` that starts at `at`, where the last step ended, given the token before it (`previous`). */
function readToken(scan: Scan, { end: at, previous }: Step): Step {
  const char = scan.text[at];
  if (/\s/.test(char)) return { end: at + 1, previous };
  if (char === "/") return readSlash(scan, at, previous);
  if (char === "\"" || char === "'") return { end: endOfString(scan.text, at), previous: char };
  if (char === "`") return { end: endOfTemplate(scan, at), previous: char };
  if (char === "(" || char === ")") return readParenthesis(scan, at, previous);
  return readWordOrPunctuator(scan.text, at, previous);
}

/** The step over the parenthesis at `at` in `scan`, after the token `previous`. */
function readParenthesis(scan: Scan, at: number, previous: string): Step {
  if (scan.text[at] === ")") return { end: at + 1, previous: scan.openParentheses.pop() ? STATEMENT_START : ")" };
  scan.openParentheses.push(KEYWORDS_WITH_A_HEAD.has(previous));
  return { end: at + 1, previous: "(" };
}

/** The `/` at `at` in `scan`, after the token `previous`: a comment, which is recorded, a regex literal, or a division sign. */
function readSlash(scan: Scan, at: number, previous: string): Step {
  const { text } = scan;
  const commentEnd = endOfComment(text, at);
  if (commentEnd > at) return { end: record(scan, [at, commentEnd]), previous };
  const end = mayBeginRegex(text, at, previous) ? endOfRegexLiteral(text, at) : at;
  return end > at ? { end, previous: OPERAND } : { end: at + 1, previous: "/" };
}

/**
 * The index after the comment that starts at `at` in `text`, or `at` itself where none does. A `/*` with no closer starts none: in a file that compiles it is the inside of
 * something read wrongly (a regex taken for a division, JSX text), and blanking from it would hide the rest of the file.
 */
function endOfComment(text: string, at: number): number {
  if (text[at + 1] === "/") return endOfLine(text, at);
  const closer = text[at + 1] === "*" ? text.indexOf("*/", at + 2) : -1;
  return closer === -1 ? at : closer + 2;
}

/** Adds `comment` to those `scan` found, and returns the index after it. */
function record(scan: Scan, comment: Scan["comments"][number]): number {
  scan.comments.push(comment);
  return comment[1];
}

/** Whether the `/` at `at` in `text` may open a regex literal after the token `previous`. `</` closes a JSX tag: nothing compares a value with a regex literal. */
function mayBeginRegex(text: string, at: number, previous: string): boolean {
  return text[at - 1] !== "<" && (!endsAnOperand(previous) || followsABlock(text, at, previous));
}

/** Whether the `/` at `at` in `text` starts its line after a `}` (`previous`): there it follows a block far more often than it divides a value. `/>` closes a JSX tag. */
function followsABlock(text: string, at: number, previous: string): boolean {
  return previous === "}" && text[at + 1] !== ">" && startsItsLine(text, at);
}

function startsItsLine(text: string, at: number): boolean {
  return text.slice(text.lastIndexOf("\n", at) + 1, at).trim() === "";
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

/** The index after the closing backtick of the template literal at `at` in `scan`. Each `${…}` in it is code, read as the rest of the file is. */
function endOfTemplate(scan: Scan, at: number): number {
  let end = endOfTemplateText(scan.text, at + 1);
  while (scan.text.startsWith("${", end)) end = endOfTemplateText(scan.text, scanCode(scan, end + 2, { lowestDepth: 0 }));
  return Math.min(end + 1, scan.text.length);
}

/** A reader of the sticky `pattern`: the index after its match at `at` in `text`, or `at` itself where it does not match there. */
function readerOf(pattern: RegExp): (text: string, at: number) => number {
  const sticky = new RegExp(pattern);
  return (text, at) => {
    sticky.lastIndex = at;
    return sticky.test(text) ? sticky.lastIndex : at;
  };
}
