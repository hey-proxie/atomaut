/** What one token of code is, given the token before it: a comment, a regex literal or a division sign, a word, a punctuator or a parenthesis. */
import type { Step } from "../blank-comments.types.ts";
import type { Scan } from "./scan.ts";
import { endOfRegexLiteral, endOfWord } from "./token-patterns.ts";

/**
 * COPIED FROM `@hey-proxie/toolchain/lib/blank-comments` at 0.18.1 (the original came from this file, HEY-81, HEY-88, HEY-99; moved by A11-615, a11ign/toolchain#82): the tick's own copy, so `row-claim.ts` runs before any install (ADR 0040, decision 4; agent-org#522).
 * COMPARED IN `src/packaging/bootstrap-copies/bootstrap-copies-match-toolchain.test.ts`: by exported names and by behaviour, against the toolchain version `package.json` declares.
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
export const OPERAND = ")";

/** The token the `)` of a control statement's head leaves behind: a statement starts there, so a `/` after it opens a regex literal. */
const STATEMENT_START = ";";

/** The step over the parenthesis at `at` in `scan`, after the token `previous`. */
export function readParenthesis(scan: Scan, at: number, previous: string): Step {
  if (scan.text[at] === ")") return { end: at + 1, previous: scan.openParentheses.pop() ? STATEMENT_START : ")" };
  scan.openParentheses.push(KEYWORDS_WITH_A_HEAD.has(previous));
  return { end: at + 1, previous: "(" };
}

/**
 * The `/` at `at` in `scan`, after the token `previous`: a comment, which is recorded, a regex literal, or a division sign.
 */
export function readSlash(scan: Scan, at: number, previous: string): Step {
  const { text } = scan;
  const commentEnd = scan.endOfComment(at);
  if (commentEnd > at) return { end: scan.record([at, commentEnd]), previous };
  const end = canBeginRegex(text, at, previous) ? endOfRegexLiteral(text, at) : at;
  return end > at ? { end, previous: OPERAND } : { end: at + 1, previous: "/" };
}

/** Whether the `/` at `at` in `text` may open a regex literal after the token `previous`. `</` closes a JSX tag: nothing compares a value with a regex literal. */
function canBeginRegex(text: string, at: number, previous: string): boolean {
  return text[at - 1] !== "<" && (!doesEndAnOperand(previous) || doesFollowABlock(text, at, previous));
}

/** Whether the `/` at `at` in `text` starts its line after a `}` (`previous`): there it follows a block far more often than it divides a value. `/>` closes a JSX tag. */
function doesFollowABlock(text: string, at: number, previous: string): boolean {
  return previous === "}" && text[at + 1] !== ">" && doesStartItsLine(text, at);
}

/** Whether the `/` at `at` in `text` starts its line: only whitespace is written before it on that line. It reads back over that whitespace and no further, so a long line costs nothing (A11-690). */
function doesStartItsLine(text: string, at: number): boolean {
  for (let index = at - 1; index >= 0; index--) {
    if (text[index] === "\n") return true;
    if (!/\s/.test(text[index])) return false;
  }
  return true;
}

/** The step over the word or punctuator at `at` in `text`, after the token `previous`. A keyword after a `.` is a property's name, so it is an operand like any other name. */
export function readWordOrPunctuator(text: string, at: number, previous: string): Step {
  const end = endOfWord(text, at);
  if (end > at) return { end, previous: previous === "." ? OPERAND : text.slice(at, end) };
  if (text.startsWith("++", at) || text.startsWith("--", at)) return { end: at + 2, previous: OPERAND };
  if (text.startsWith("...", at)) return { end: at + 3, previous: "..." };
  return { end: at + 1, previous: isNonNullAssertion(text, at, previous) ? previous : text[at] };
}

/** Whether `at` in `text` is TypeScript's postfix `!`, written against its operand (`previous`): what follows it reads as what follows the operand. */
function isNonNullAssertion(text: string, at: number, previous: string): boolean {
  return text[at] === "!" && text[at + 1] !== "=" && !/\s/.test(text[at - 1] ?? " ") && doesEndAnOperand(previous);
}

export function doesEndAnOperand(token: string): boolean {
  return !KEYWORDS_EXPECTING_A_VALUE.has(token) && ENDS_AN_OPERAND.test(token);
}
