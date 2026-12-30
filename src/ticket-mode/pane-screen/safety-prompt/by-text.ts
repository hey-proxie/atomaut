/** module: a dangerous `rm` or unreadable-command prompt the dialog reader could not read, read by its fixed text */
import { HINT_LINES, isFrame, OUTPUT_MARK, paneLines } from "../../../sessions/pane-dialog-read.ts";
import type { PanePrompt } from "../safety-prompt.types.ts";
import { takeNotice } from "./notice.ts";
import { blocksOf, RULE, squeeze, toolBox } from "./tool-box.ts";

/** The first words of the warnings Claude Code gives an `rm` it calls dangerous, which are what a prompt read by its text starts from (HEY-139). */
const DANGEROUS_RM_WARNING = /^Dangerous rm operation on (?:possibly-empty variable|statically-unresolvable target)/i;
/** The first words of {@link PARSE_WARNING}'s two wordings: a command too long for the pane has no heading on screen, so its prompt is read by its text too (HEY-471). Anchored, so that output quoting the warning is not one. */
const PARSE_WARNING_START = /^(?:Claude Code can't be sure it read this command the way the shell will|This command could not be checked for dangerous rm operations: the shell may read it differently)/i;
/** The lines a dangerous `rm`'s prompt ends with, when it is read by its text: its question, its two choices, and a key hint that may be wrapped. */
const FOOT_QUESTION = /^Do you want to proceed\?$/;
const FOOT_YES = /^(?:[›❯▶➤]\s*)?(?:1[.)]\s+)?Yes$/;
const FOOT_NO = /^(?:[›❯▶➤]\s*)?(?:2[.)]\s+)?No(?:\s+\(esc\))?$/;
const KEY_HINT_START = /^(?:tab to amend|esc to cancel)\b/i;
const CANCEL_HINT = /\besc to cancel\b/i;

/**
 * A dangerous `rm` or unreadable-command prompt in the text `pane` that the dialog reader could not read, by its fixed text (HEY-139, HEY-471): the warning, then the question, its two choices and the key hint at the foot of the
 * pane, however the box above them is drawn. A question menu, or output that quotes a prompt, does not end that way. The command is the one under the tool heading, or "" when none is on screen. PURE.
 * @param pane the agent's pane text
 */
export function promptByText(pane: string): PanePrompt | null {
  const lines = paneLines(pane).map((line) => line.trim());
  const asked = lines.findLastIndex((line) => FOOT_QUESTION.test(line));
  if (asked === -1 || !isMenuAtFoot(lines.slice(asked + 1))) return null;
  const above = lines.slice(0, asked);
  const warning = warningByText(above);
  if (warning === undefined) return null;
  const { command = "", agent } = toolBox(blocksOf(above)) ?? {};
  return { kind: "safety", command, warning, firstLine: lines[asked], ...(agent !== undefined && { agent }) };
}

/**
 * Whether `under`, the lines below a question, are its `Yes` and `No` choices and the key hint, and nothing else. PURE.
 * @param under the lines below the question
 */
function isMenuAtFoot(under: readonly string[]): boolean {
  const [yes = "", no = "", ...hint] = under.filter((line) => line !== "" && !isFrame(line) && !RULE.test(line));
  return FOOT_YES.test(yes) && FOOT_NO.test(no) && isKeyHint(hint);
}

/**
 * Whether `lines` are one key hint that offers Esc, as a narrow pane may wrap it. PURE.
 * @param lines the lines to test
 */
function isKeyHint(lines: readonly string[]): boolean {
  const hint = lines.join(" ");
  return lines.length <= HINT_LINES && KEY_HINT_START.test(hint) && CANCEL_HINT.test(hint) && !OUTPUT_MARK.test(hint);
}

/**
 * The dangerous-`rm` or unreadable-command warning that ends the lines `above` the question: the whole of their last block, since a pane wraps it. Undefined when that block is neither. PURE.
 * @param above the lines above the question
 */
function warningByText(above: readonly string[]): string | undefined {
  const last = blocksOf(takeNotice(above).rest).at(-1);
  const text = squeeze(last?.lines ?? []);
  return DANGEROUS_RM_WARNING.test(text) || PARSE_WARNING_START.test(text) ? text : undefined;
}
