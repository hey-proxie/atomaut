/** PURE, and a leaf: the dialog reader it builds on imports nothing. */
import { isFrame, readDialogLines } from "../../sessions/pane-dialog-read.ts";
import type { PanePrompt } from "./safety-prompt.types.ts";
import { promptByText } from "./safety-prompt/by-text.ts";
import { QUESTION, takeNotice } from "./safety-prompt/notice.ts";
import { whatIsAsked } from "./safety-prompt/tool-box.ts";
import { trustPrompt } from "./safety-prompt/trust.ts";

/** The longest first line the board shows for a prompt it does not recognise. */
const FIRST_LINE_CHARS = 120;
/** The most characters of an unrecognised dialog's text the board logs (A11-496): enough for its question and choices, not a screen of the agent's output. */
export const DIALOG_TEXT_CHARS = 1000;

/** The choice of the resume menu the board picks. */
export const RESUME_SUMMARY = "Resume from summary";
const RESUME_FULL = "Resume full session as-is";

/** The choice older Claude Code draws for No: `No, and tell Claude what to do differently (esc)`. */
const NO_CHOICE_ESC = /^No\b.*\(esc\)$/i;
/** The choice Claude Code 2.1.310 draws for No: exactly `No`. It is a safety prompt's only inside a tool's ruled box, because the start dialogs' No means exit (`No, exit`). The start dialogs, which the pool answers Yes first (`pool-start.ts`), are never read as safety prompts here. */
const NO_CHOICE = /^No$/i;

/** The lines of a dialog wrapped in more than four paragraph lines are not all in its paragraph: they are the lines above it, back to the rule Claude Code draws on top of a dialog. */
const BOX_LINES = 12;

/**
 * What a running agent's pane shows, or null when it shows no prompt (or could not be read): the dialog on it, and for a dangerous `rm` also the prompt its fixed text shows. Claude Code asks a person before some commands even with permissions bypassed,
 * and nobody answers on an unattended run, so the pool answers No to a safety prompt. PURE.
 * @param pane the agent's pane text, or null when it could not be read
 */
export function readSafetyPrompt(pane: string | null): PanePrompt | null {
  if (pane === null) return null;
  const read = dialogPrompt(pane);
  if (read !== null && read.kind !== "unrecognised") return read;
  return promptByText(pane) ?? read;
}

/**
 * What the dialog reader makes of the text `pane`, or null when it finds no dialog on it. PURE.
 * @param pane the agent's pane text
 */
function dialogPrompt(pane: string): PanePrompt | null {
  const read = readDialogLines(pane);
  if (read === null) return null;
  const { dialog, paragraph, above } = read;
  const firstLine = paragraph[0].slice(0, FIRST_LINE_CHARS);
  const safety = safetyPromptOf(read, firstLine);
  if (safety !== null) return safety;
  if (isResumeMenu(dialog.choices)) return { kind: "resume-menu", firstLine };
  return trustPrompt([...dialogBox(above), ...paragraph]) ?? unrecognisedPrompt(read);
}

/**
 * A dialog the board cannot classify, with its text for the log, and the time it says Claude Code will block the request by itself in, when its own lines say so. PURE.
 * `dialog` tells one such dialog from another: its own lines with the notice and the blank lines taken out, so that a falling countdown, or a notice that goes away, leaves it the same.
 * @param read the dialog as the reader found it
 */
function unrecognisedPrompt(read: NonNullable<ReturnType<typeof readDialogLines>>): PanePrompt {
  const { dialog, paragraph, above } = read;
  const own = [...dialogBox(above), ...paragraph];
  const { blocksInMs } = takeNotice(own);
  return {
    kind: "unrecognised",
    firstLine: (takeNotice(paragraph).rest[0] ?? paragraph[0]).slice(0, FIRST_LINE_CHARS),
    text: [...own, ...dialog.choices].join("\n").slice(0, DIALOG_TEXT_CHARS),
    dialog: [...steadyLines([...above, ...paragraph]), ...dialog.choices].join("\n"),
    ...(blocksInMs !== undefined && { blocksInMs }),
  };
}

/** The dialog's own lines among `lines`, with the notice and the blank lines taken out. PURE. */
const steadyLines = (lines: readonly string[]): readonly string[] => dialogBox(takeNotice(lines).rest.filter((line) => line !== ""));

/** Claude Code's question before it resumes a large session (HEY-398), told by its two choices: its heading and its third choice are not relied on, only that its `choices` hold both. PURE. */
const isResumeMenu = (choices: readonly string[]): boolean => [RESUME_SUMMARY, RESUME_FULL].every((start) => choices.some((choice) => choice.startsWith(start)));

function safetyPromptOf(read: NonNullable<ReturnType<typeof readDialogLines>>, firstLine: string): PanePrompt | null {
  const { dialog, paragraph, above } = read;
  const asked = paragraph.findIndex((line) => QUESTION.test(line));
  if (asked === -1) return null;
  const { boxed, ...what } = whatIsAsked(above, paragraph.slice(0, asked));
  const declinable = dialog.choices.some((choice) => NO_CHOICE_ESC.test(choice)) || (boxed && dialog.choices.some((choice) => NO_CHOICE.test(choice)));
  return declinable ? { kind: "safety", ...what, firstLine } : null;
}

/**
 * The dialog's own lines above its paragraph: those under the last frame line, or the last {@link BOX_LINES} when none is on screen. Never the agent's output above the dialog, which may
 * quote any question. PURE.
 * @param above the lines above the dialog's paragraph
 */
function dialogBox(above: readonly string[]): readonly string[] {
  const top = above.findLastIndex((line) => isFrame(line));
  return above.slice(top === -1 ? -BOX_LINES : top + 1);
}
