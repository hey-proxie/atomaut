/** Imports nothing, on purpose: pane-dialog.ts imports worker-state.ts, and through it the GitHub ticket adapter, so ticket mode can read a pane without loading them. */

/** The pane lines read: the dialog is at the bottom of the screen, so the tail is enough and a long scrollback is not parsed. */
const WINDOW = 60;
const QUESTION_LINES = 4;
const QUESTION_CHARS = 300;
const CHOICE_CHARS = 120;
const MAX_CHOICES = 8;

export type Dialog = { question: string; choices: string[] };

const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
/** A line that is only a frame: box drawing, rules. Blank lines are `""` and are tested separately. */
const FRAME = /^[\s─━═│┃┌┐└┘╭╮╰╯├┤┬┴┼\-_=+|]+$/;
/** The footer a menu draws under its options. `esc to interrupt` is a WORKING pane, not a menu, and is deliberately absent. */
const HINTS: readonly RegExp[] = [
  /\b(?:press )?enter to (?:confirm|select|continue|accept|submit|choose)\b/i,
  /\besc(?:ape)? to (?:cancel|go back|exit|dismiss|close)\b/i,
  /(?:↑|↓|up\/down|arrow keys?)[^\n]{0,30}(?:navigate|select|choose|move)/i,
  /\buse (?:the )?arrow keys\b/i,
];
/** `[indent][selector + spaces][number + . or ) + spaces]text`. A bare `>` is a selector only before a number, because `> text` is a quotation. */
const LINE = /^( *)(?:([›❯▶➤]|>(?=\s+\d{1,2}[.)]\s))( +))?(?:(\d{1,2})[.)]( +))?(\S.*?)\s*$/;

type Line = { indent: number; col: number; marker: boolean; number: number | null; text: string };

const isHint = (line: string): boolean => HINTS.some((hint) => hint.test(line));
export const isFrame = (line: string): boolean => line !== "" && FRAME.test(line);
/**
 * The lines of the text `pane` as this reader sees them: no ANSI, no frame side bars or trailing blanks, indentation kept. PURE.
 *
 * @param pane the pane's text, as the terminal drew it
 */
export const paneLines = (pane: string): string[] => pane.replace(ANSI, "").split("\n").map(cleaned);
const isMenuTail = (line: string): boolean => line === "" || isFrame(line) || isHint(line);
const isUnnumberedText = (line: Line | null | undefined): boolean => line !== null && line?.number === null && !line?.marker;
const isParagraphLine = (line: string, parsedLine: Line | null | undefined): boolean => line !== "" && !isFrame(line)
  && !(parsedLine?.marker === true || (parsedLine?.number ?? null) !== null);

const squeeze = (text: string, chars: number): string => text.replace(/\s+/g, " ").trim().slice(0, chars);

/**
 * A line below an option that continues it: not blank, not itself an option, and indented past it.
 *
 * @param line the line below the option, or `null` when there is none
 * @param option the option the line may continue
 */
const continues = (line: Line | null, option: Line): boolean => line !== null && line.number === null && !line.marker && line.indent > option.indent;

/** A dialog with the lines it was read from: the question's paragraph as the pane draws it, every line above that paragraph, trimmed, and which choice the selector is on, null when the pane marks none. */
export type DialogLines = { dialog: Dialog; paragraph: string[]; above: string[]; selected: number | null };

/**
 * Does this pane text show a menu or dialog waiting for a choice? `null` for a text that is not one, and for `null`: a pane that could not be read shows no dialog and is not
 * claimed to show none -- the caller keeps what it knew. The pool's decline of a Claude Code safety prompt reads the same dialogs the org's seats do, so both use this one judgment.
 *
 * PURE.
 *
 * @param pane the pane's text, or `null` when it could not be read
 * @returns the question as the pane words it (its paragraph, joined) and the choices without their numbers or selectors
 */
export const readDialog = (pane: string | null): Dialog | null => readDialogLines(pane)?.dialog ?? null;

/**
 * {@link readDialog} with the lines it was read from, for a caller that needs more of the screen than the question: the paragraph's own lines (the first is the prompt's first
 * line) and the lines above it (a tool's heading and what it asks to run). `readDialog`'s answer is the `dialog` of this one.
 * A numbered list needs a selector on one of its lines or a key hint under it, and a bare selector list needs the hint: `› Ask Codex to do anything` over `? for shortcuts` is an idle prompt.
 *
 * PURE.
 *
 * @param pane the pane's text, or `null` when it could not be read
 */
export function readDialogLines(pane: string | null): DialogLines | null {
  if (pane === null) return null;
  const raw = paneLines(pane).slice(-WINDOW);
  const tail = menuTail(raw);
  if (tail === null) return null;
  return dialogFromTail(raw, tail);
}

function dialogFromTail(raw: string[], { end, hinted }: { end: number; hinted: boolean; }): DialogLines | null {
  const lines = raw.map((line) => (line === "" || isFrame(line) ? null : parsed(line)));
  const found = optionRunOf(lines, end);
  if (found === null) return null;
  if (!found.selector && !hinted) return null;
  return dialogFromOptions({ raw, lines, run: found.run, end });
}

/**
 * The option run and whether it is a selector menu: a numbered run is preferred over a bare selector run.
 *
 * @param lines the parsed lines, blanks and frames as `null`
 * @param end the index of the menu's last non-tail line
 */
function optionRunOf(lines: (Line | null)[], end: number): { run: number[]; selector: boolean; } | null {
  const numbered = numberedRun(lines, end);
  const run = numbered ?? selectorRun(lines, end);
  if (run === null) return null;
  return { run, selector: numbered !== null && run.some((at) => lines[at]?.marker === true) };
}

function dialogFromOptions({ raw, lines, run, end }: { raw: string[]; lines: (Line | null)[]; run: number[]; end: number; }): DialogLines | null {
  const { paragraph, aboveAt } = questionParagraph(raw, lines, run[0]);
  if (paragraph.length === 0) return null;
  const choices = choiceTexts({ raw, lines, run, end });
  const marked = run.findIndex((index) => lines[index]?.marker === true);
  return { dialog: { question: squeeze(paragraph.join(" "), QUESTION_CHARS), choices: choices.slice(0, MAX_CHOICES) }, paragraph, above: raw.slice(0, aboveAt + 1).map((line) => line.trim()),
    selected: marked === -1 ? null : marked };
}

/**
 * THE TAIL IS ALL THAT MAY FOLLOW A LIVE MENU: blank lines, a frame, its key hints. Anything else (a
 * prompt, a spinner, more output) means the menu is behind us. Walks the tail up from the last line and
 * says where the menu ends and whether any of the tail was a key hint.
 *
 * @param raw the pane's lines, the tail last
 * @returns the index of the last non-tail line with whether a hint was among the tail, or `null` when the whole window is tail
 */
function menuTail(raw: string[]): { end: number; hinted: boolean; } | null {
  let end = raw.length - 1;
  let hinted = false;
  while (end >= 0 && isMenuTail(raw[end])) {
    if (isHint(raw[end])) hinted = true;
    end--;
  }
  if (end < 0) return null;
  return { end, hinted };
}

/**
 * The question's paragraph above the options: up to `QUESTION_LINES` lines of prose, skipping at most two
 * blank or frame lines just above the options. Empty when there is no paragraph, which is no dialog.
 *
 * @param raw the pane's lines, the tail last
 * @param lines the parsed lines, blanks and frames as `null`
 * @param start the index of the first option line
 * @returns the paragraph's lines, first to last, trimmed, and the index the `above` slice ends at
 */
function questionParagraph(raw: string[], lines: (Line | null)[], start: number): { paragraph: string[]; aboveAt: number; } {
  let at = start - 1;
  for (let skipped = 0; skipped < 2 && at >= 0 && (raw[at] === "" || isFrame(raw[at])); skipped++) at--;
  const paragraph: string[] = [];
  while (at >= 0 && paragraph.length < QUESTION_LINES && isParagraphLine(raw[at], lines[at])) paragraph.unshift(raw[at--].trim());
  return { paragraph, aboveAt: at };
}

/**
 * Each option's text: its own line, plus the continuation lines below it up to the next option or the
 * tail, squeezed to `CHOICE_CHARS`.
 *
 * @param seams the pane's lines and the run they were read from
 * @param seams.raw the pane's lines, the tail last
 * @param seams.lines the parsed lines, blanks and frames as `null`
 * @param seams.run the option lines' indices, first to last
 * @param seams.end the index of the last option line
 * @returns the option texts, in the run's order
 */
function choiceTexts({ raw, lines, run, end }: { raw: string[]; lines: (Line | null)[]; run: number[]; end: number; }): string[] {
  return run.map((index, position) => {
    const next = position + 1 < run.length ? run[position + 1] : end + 1;
    const continued = raw.slice(index + 1, next).filter((line) => line !== "" && !isFrame(line)).map((line) => line.trim());
    return squeeze([(lines[index] as Line).text, ...continued].join(" "), CHOICE_CHARS);
  });
}

/**
 * A `›`-marked line with no number and at least one sibling aligned under its text, ending at `end`.
 *
 * @param lines the parsed lines, blanks and frames as `null`
 * @param end the index of the last option line
 * @returns the option lines' indices, or `null`
 */
function selectorRun(lines: (Line | null)[], end: number): number[] | null {
  let at = end;
  while (at >= 0 && !(lines[at]?.marker === true && lines[at]?.number === null)) at--;
  if (at < 0) return null;
  const selected = lines[at] as Line;
  const aligned = (line: Line | null): boolean => line !== null && !line.marker && line.number === null && line.indent === selected.col;
  for (let below = at + 1; below <= end; below++) if (!aligned(lines[below])) return null;
  let first = at;
  while (first > 0 && aligned(lines[first - 1])) first--;
  const run = Array.from({ length: end - first + 1 }, (_, i) => first + i);
  return run.length >= 2 ? run : null;
}

/**
 * `1. a` `2. b` ... `n. z` ending at or above `end`, nothing but continuations between its last line and `end`.
 *
 * @param lines the parsed lines, blanks and frames as `null`
 * @param end the index of the menu's last non-tail line
 * @returns the option lines' indices, first to last, or `null`
 */
function numberedRun(lines: (Line | null)[], end: number): number[] | null {
  let last = end;
  while (last >= 0 && (lines[last]?.number ?? null) === null) last--;
  if (last < 0) return null;
  const lastLine = lines[last] as Line;
  for (let at = last + 1; at <= end; at++) if (!continues(lines[at], lastLine)) return null;
  const found = numbersBelow(lines, last, lastLine.number as number);
  if (found === null) return null;
  return found.length >= 2 ? found : null;
}

/**
 * The numbers below the last one: from the last one's number down to 1, each must be the number of a line
 * found by walking down past unnumbered text, with only continuations between that line and the one found
 * above it. `null` when a number is missing or something else sits between.
 *
 * @param lines the parsed lines, blanks and frames as `null`
 * @param last the index of the last option's line
 * @param lastNumber the last option's number
 * @returns the run's indices, last to first, or `null` for a run that is not unbroken
 */
function numbersBelow(lines: (Line | null)[], last: number, lastNumber: number): number[] | null {
  const found = [last];
  for (let want = lastNumber - 1; want >= 1; want--) {
    if (!extendRunUpward(lines, found, want)) return null;
  }
  return found;
}

function extendRunUpward(lines: (Line | null)[], run: number[], want: number): boolean {
  let at = run[0] - 1;
  while (at >= 0 && isUnnumberedText(lines[at])) at--;
  const line = at >= 0 ? lines[at] : null;
  if (line === null || line === undefined || line.number !== want) return false;
  if (!gapContinues({ lines, from: at + 1, to: run[0], line })) return false;
  run.unshift(at);
  return true;
}

function gapContinues({ lines, from, to, line }: { lines: (Line | null)[]; from: number; to: number; line: Line; }): boolean {
  for (let between = from; between < to; between++) if (!continues(lines[between], line)) return false;
  return true;
}

function parsed(line: string): Line | null {
  const match = LINE.exec(line);
  if (match === null) return null;
  const [, spaces, marker, gap = "", number, , text] = match;
  return { indent: spaces.length, col: spaces.length + (marker === undefined ? 0 : marker.length + gap.length), marker: marker !== undefined,
    number: number === undefined ? null : Number(number), text };
}

/**
 * One pane line with its frame's side bars and trailing blanks off, and its indentation kept: the options of one menu are aligned.
 *
 * @param raw the pane line, as it was drawn
 */
function cleaned(raw: string): string {
  return raw.replace(/\t/g, "  ").replace(/^(\s*)[│┃]/, "$1 ").replace(/[│┃]\s*$/, "").replace(/\s+$/, "");
}
