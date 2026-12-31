/**
 * COPIED FROM `@hey-proxie/toolchain/lib/blank-comments` at 0.18.1 (the original came from this file, HEY-81, HEY-88, HEY-99; moved by A11-615, a11ign/toolchain#82): the tick's own copy, so `row-claim.ts` runs before any install (ADR 0040, decision 4; agent-org#522).
 * COMPARED IN `src/packaging/bootstrap-copies/bootstrap-copies-match-toolchain.test.ts`: by exported names and by behaviour, against the toolchain version `package.json` declares.
 * CHANGED FROM THE ORIGINAL, for this repository's lint, which carries no suppressions for this file: the state a scan accumulates sits behind one class, `Scan` (`max-classes-per-file`), whose mutator methods stand for the assignments the original makes to the scan's properties (`no-param-reassign`); the functions that move a frame read the top of the stack into a local, and `pushTemplate`, `readAngle` and `readAngleInTag` drop the frame parameter for the same rule and for `max-params`; the type-argument step of `advanceCode` is its own function `advanceTypes`, for `max-block-statements`. The scan is the same scan: the same frames, the same steps, the same answers.
 * THE SCAN IS IN PARTS HERE, in `blank-comments/` (the original is one file): the patterns (`token-patterns.ts`), the state of a scan (`scan.ts`), one token of code (`code-tokens.ts`), the stack of frames (`frame-stack.ts`), and the frames that read code (`code-frames.ts`) and JSX (`jsx-frames.ts`).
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
 * NO PACKAGE IMPORTS: the readers of this module run on a host before any install, so it and its parts import only each other, by relative path.
 */

import type { BlankCommentsOptions, Frame, JsxSetting } from "./blank-comments.types.ts";
import { advanceCode, advanceTemplate } from "./blank-comments/code-frames.ts";
import { codeFrame } from "./blank-comments/frame-stack.ts";
import { advanceElement, advanceTag } from "./blank-comments/jsx-frames.ts";
import { Scan } from "./blank-comments/scan.ts";
import { endOfLine } from "./blank-comments/token-patterns.ts";

/** The last text blanked, with its answer. A walk asks for one file's imports and then for the names each binds, so one text arrives several times in a row (HEY-88). */
const lastBlanking = { text: "", jsx: false, blanked: "" };

/** Whether the file at `path` is one TypeScript reads JSX in, by its extension: what `jsx` asks of a caller that has a path. */
export function isJsxFile(path: string): boolean {
  return /\.[jt]sx$/.test(path);
}

/**
 * `text` with each comment turned to spaces and its line breaks kept, so every offset and line number is the file's own. A `#!` line is left as written.
 * `jsx` says that `text` is a `.tsx` or `.jsx` file's.
 */
export function blankComments(text: string, { jsx = false }: BlankCommentsOptions = {}): string {
  if (text !== lastBlanking.text || jsx !== lastBlanking.jsx) Object.assign(lastBlanking, { text, jsx, blanked: scanAndBlank(text, { jsx }) });
  return lastBlanking.blanked;
}

function scanAndBlank(text: string, { jsx }: JsxSetting): string {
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
  return comment.replaceAll(/[^\n\r\u{2028}\u{2029}]+/gu, (run) => " ".repeat(run.length));
}

/** The next piece of work of the frame on top of `stack`, in `scan`. */
function advance(scan: Scan, stack: Frame[]): void {
  const frame = stack.at(-1);
  if (frame === undefined) return;
  switch (frame.kind) {
    case "code": { advanceCode(scan, stack); break; }
    case "template": { advanceTemplate(scan, stack, frame); break; }
    case "element": { advanceElement(scan, stack, frame); break; }
    default: { advanceTag(scan, stack, frame); }
  }
}
