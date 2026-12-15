/**
 * COPIED FROM `@a11ign/toolchain/lib/blank-comments` at 0.17.3 (the original came from this file, HEY-81, HEY-88, HEY-99; moved by A11-615, a11ign/toolchain#82): the tick's own copy, so `work-gate.ts`, `work-tick.ts` and `wake.ts` run before any install (ADR 0040, decision 4; agent-org#522).
 * COMPARED IN `src/packaging/bootstrap-copies-match-toolchain.test.ts`: by exported names and by behaviour, against the toolchain version `package.json` declares.
 * ==== end of copy header ====
 *
 * TAKEN FROM agent-org's `src/lib/blank-comments.ts` (HEY-81, HEY-88, HEY-99; a11ign/toolchain A11-615). Its copy there is the tick's own, which runs before any install.
 *
 * module: comments blanked to spaces by a scanner that reads strings, template literals and regex literals (HEY-81)
 *
 * A `/*` or a `//` inside a literal is not a comment. A stripper that cannot tell blanks the code after it, and a guard that reads through it passes on a file it never fully read: one string
 * holding `/*` blanked 190 lines of a test. A regex that skips strings only fails the other way round: a backtick inside a regex literal opens a template literal that was never written, and
 * every real comment up to the next backtick stays. So the previous token decides whether a `/` begins a regex literal: the rule of `@a11ign/toolchain/lib/source-text`'s tokenizer, with TypeScript's `!`, JSX's `</`, the `)` of a control statement's head and a block's `}` read as well.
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

/**
 * `openParentheses` holds, for each `(` still open, whether it opens the head of a control statement. `notElements` holds each `<` found to start no JSX element: without it, one
 * in the braces of another is tried twice for each time the outer one is, which doubles with every level.
 */
type Scan = Readonly<{ text: string; jsx: boolean; comments: [start: number, end: number][]; openParentheses: boolean[]; notElements: Set<number> }>;
/** Where the next token starts, and the last token that was not space or a comment. */
type Step = Readonly<{ end: number; previous: string }>;
/** The elements open somewhere in a JSX element, the innermost first. */
type Open = Readonly<{ name: string; outer: Open }> | null;
/** How far a JSX element is read, and what is open there. */
type Place = Readonly<{ end: number; open: Open }>;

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
  const scan: Scan = { text, jsx, comments: [], openParentheses: [], notElements: new Set() };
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
  if (char === "<" && scan.jsx) return readAngle(scan, at, previous);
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

/** The step over the `<` at `at` in `scan`, a JSX file's, after the token `previous`: a whole element where an expression may start, else a punctuator. */
function readAngle(scan: Scan, at: number, previous: string): Step {
  const end = endsAnOperand(previous) ? at : endOfElement(scan, at);
  return end > at ? { end, previous: OPERAND } : readWordOrPunctuator(scan.text, at, previous);
}

/**
 * The index after the element or fragment that starts at `at` in `scan`, whose comments are then recorded, or `at` itself where none starts there. A `<` whose element is not closed
 * by its own name is none, as in the generic function type `<T>(x: T) => T`: what was read of it is dropped, and the caller reads it as code.
 */
function endOfElement(scan: Scan, at: number): number {
  if (scan.notElements.has(at) || endOfElementOpener(scan.text, at) === at) return at;
  const attempt: Scan = { ...scan, comments: [], openParentheses: [] };
  let place: Place = { end: at, open: null };
  do place = readElementPart(attempt, place); while (place.open !== null && place.end < scan.text.length);
  if (place.open !== null) return ruleOut(scan, at);
  attempt.comments.forEach((comment) => record(scan, comment));
  return place.end;
}

/** Notes in `scan` that the `<` at `at` starts no element, and returns `at`. */
function ruleOut(scan: Scan, at: number): number {
  scan.notElements.add(at);
  return at;
}

/** The reading of `scan` after the part of an element at `place`: a tag, a `{…}` of code, or JSX text, which holds no comment, string or template. */
function readElementPart(scan: Scan, place: Place): Place {
  const { end: at, open } = place;
  if (scan.text[at] === "<") return readTag(scan, place);
  if (scan.text[at] === "{") return { end: endOfBraces(scan, at), open };
  const end = endOfJsxText(scan.text, at);
  return end > at ? { end, open } : notAnElement(scan);
}

/** The reading that ends an element's at the end of `text` and says it is none: something is left open. */
function notAnElement({ text }: Scan): Place {
  return { end: text.length, open: { name: "", outer: null } };
}

/** The reading of `scan` after the opening, closing or self-closing tag whose `<` is at `at`, with `open` the elements open before it. */
function readTag(scan: Scan, { end: at, open }: Place): Place {
  let step: Step = { end: at + 1, previous: "" };
  while (step.end < scan.text.length && scan.text[step.end] !== ">") step = readTagToken(scan, step);
  if (step.end >= scan.text.length) return notAnElement(scan);
  const end = step.end + 1;
  if (scan.text[at + 1] === "/") return closeElement(scan, { end, open }, tagName(scan.text, at));
  return { end, open: step.previous === "/" ? open : { name: tagName(scan.text, at), outer: open } };
}

/** The reading of `scan` after a closing tag that gives `name` and ends before `end`. TypeScript closes only the innermost of `open`, and only by its own name. */
function closeElement(scan: Scan, { end, open }: Place, name: string): Place {
  return open?.name === name ? { end, open: open.outer } : notAnElement(scan);
}

/** The name the tag at `at` in `text` gives. */
function tagName(text: string, at: number): string {
  const from = endOfTagStart(text, at);
  return text.slice(from, endOfTagName(text, from));
}

/** The step over the token at `at` inside a tag of `scan`, after the token `previous`. A comment there is one, as it is in code. */
function readTagToken(scan: Scan, { end: at, previous }: Step): Step {
  const char = scan.text[at];
  if (/\s/.test(char)) return { end: at + 1, previous };
  const commentEnd = char === "/" ? endOfComment(scan.text, at) : at;
  if (commentEnd > at) return { end: record(scan, [at, commentEnd]), previous };
  if (char === "{") return { end: endOfBraces(scan, at), previous: "}" };
  if (char === "<") return { end: endOfAngleInTag(scan, at, previous), previous: ">" };
  return { end: Math.max(endOfAttributeString(scan.text, at), at + 1), previous: char };
}

/** The index after what the `<` at `at` in a tag of `scan` starts: after `=` (`previous`) an element given as an attribute's value (`a=<b/>`), else the tag's type arguments (`<Select<string>`). */
function endOfAngleInTag(scan: Scan, at: number, previous: string): number {
  if (previous !== "=") return endOfTypeArguments(scan, at);
  const end = endOfElement(scan, at);
  return end > at ? end : scan.text.length;
}

/** The index after the type arguments whose `<` is at `at` in `scan`. They are types, read as code with no element in it. */
function endOfTypeArguments(scan: Scan, at: number): number {
  const types: Scan = { ...scan, jsx: false };
  let step: Step = { end: at, previous: "" };
  let open = 0;
  do { open += angleChange(scan.text, step.end); step = readToken(types, step); } while (open > 0 && step.end < scan.text.length);
  return step.end;
}

/** What the character at `at` in the type written in `text` does to the number of open `<`. The `>` of `=>` closes none. */
function angleChange(text: string, at: number): number {
  if (text[at] === "<") return 1;
  return text[at] === ">" && text[at - 1] !== "=" ? -1 : 0;
}

/** The index after the `}` that closes the `{` at `at` in a JSX element of `scan`, or the end of the text where none does. What it holds is code. */
function endOfBraces(scan: Scan, at: number): number {
  return scanCode(scan, at + 1, { lowestDepth: 0 });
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
