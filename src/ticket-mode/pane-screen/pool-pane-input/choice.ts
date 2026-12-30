// @ts-check
/** module: the one choice of the dialog on a screen that a person named, and the keys that pick it. PURE */
import { readDialogLines } from "../../../sessions/pane-dialog-read.ts";
import type { DialogLines } from "../../../sessions/pane-dialog-read.types.ts";
import type { ChoiceMatch, Picked, Refusal } from "../pool-pane-input.types.ts";
import { quoted } from "./refusal.ts";

/**
 * The one choice of the dialog a screen shows that a person named, by its words or else by the number it is drawn with, and the keys that move the selector to it and press it; or why there is none. PURE.
 *
 * @param screen the pane's visible text
 * @param wanted the words, or the number, the person gave
 */
export function pickChoice(screen: string, wanted: string): Picked | Readonly<Refusal> {
  const read = readDialogLines(screen);
  if (read === null) return { refusal: "shows no dialog to choose from: read it with pane, and send text or keys" };
  const { choices } = read.dialog;
  const found = named(read, wanted);
  if (found.length !== 1) return { refusal: `has ${found.length === 0 ? "no choice" : `${found.length} choices`} matching "${wanted}": its dialog's choices are ${quoted(choices)}` };
  if (read.selected === null) return { refusal: `shows no selected choice, so the board cannot tell where to move from: send keys. Its dialog's choices are ${quoted(choices)}` };
  const moves = found[0] - read.selected;
  return { choice: choices[found[0]], keys: [...Array.from({ length: Math.abs(moves) }, () => moves > 0 ? "down" : "up"), "enter"] };
}

/**
 * The indices of the choices `wanted` names: by their words, else, on a numbered menu, the one drawn with that number. PURE.
 *
 * @param read the dialog as it was read
 * @param read.dialog the question and its choices
 * @param read.numbered whether the menu draws numbers
 * @param wanted the words, or the number, the person gave
 */
function named({ dialog, numbered }: DialogLines, wanted: string): number[] {
  const byWords = matching(dialog.choices, wanted);
  if (!numbered || byWords.length > 0 || !CHOICE_NUMBER.test(wanted.trim())) return byWords;
  const at = Number(wanted) - 1;
  return at >= 0 && at < dialog.choices.length ? [at] : [];
}

/** A choice given as the number a menu draws it with. */
const CHOICE_NUMBER = /^\d{1,2}$/;

/**
 * The indices of the choices that are the words given, else of those that begin with them, so "Yes" still names one beside "Yes, and don't ask again". Words inside a choice never name it: the wrong key would be
 * pressed. PURE.
 *
 * @param choices the dialog's choices
 * @param wanted the words the person gave
 */
function matching(choices: readonly string[], wanted: string): number[] {
  const asked = comparable(wanted);
  const where = (names: ChoiceMatch): number[] => choices.flatMap((choice, at) => (names(comparable(choice)) ? [at] : []));
  const exact = where((choice) => choice === asked);
  return exact.length > 0 ? exact : where((choice) => doesBeginWith(choice, asked));
}

/** `words` as a choice is compared: case ignored, runs of space as one. PURE. */
const comparable = (words: string): string => words.replaceAll(/\s+/g, " ").trim().toLowerCase();

/** Whether `choice` begins with the whole words `asked`: "no" begins "no, exit", and neither "nope" nor "yes, i know". PURE. */
const doesBeginWith = (choice: string, asked: string): boolean => choice.startsWith(asked) && !/^[\p{L}\p{N}]/u.test(choice.slice(asked.length));
