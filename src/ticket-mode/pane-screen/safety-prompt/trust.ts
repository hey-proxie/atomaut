/** module: a trust prompt: Claude Code asking a person to trust a directory */
import { isFrame } from "../../../sessions/pane-dialog-read.ts";
import type { PanePrompt } from "../safety-prompt.types.ts";

/**
 * The question of every Claude Code trust dialog: the start dialog's ("a project", "is" in 2.1.336) and the one `--add-dir` and `/cd` raise since 2.1.326 ("a directory"). It starts its
 * line, after only the dialog's own lead-in: a command, a description or an agent's output that quotes it does not. A start trust dialog the pool does not answer (not its own folder, or out of answers) reads as a trust prompt.
 */
const TRUST_QUESTION = /^(?:This session hasn't worked here before\.\s+|Quick safety check:\s+)?is this a (?:project|directory) you created or one you trust\?/i;
/** The heading the directory is drawn under, on its own line or the next: `--add-dir`'s, `/cd`'s, and the one for a session that moved. */
const NEW_DIRECTORY = /^(?:Adding a new directory|Moving to a new directory|Now in a new directory):\s*(.*)$/;

/**
 * The sentence the card shows for a trust prompt (A11-468). PURE.
 * @param directory the directory the dialog names, or null when it names none
 */
export const trustSentence = (directory: string | null): string => `Claude Code is asking to trust ${directory ?? "a directory"}: answer it in the terminal`;

/**
 * A trust prompt, when the dialog's own lines ask Claude Code's trust question, with the directory they name. Null for any other dialog. PURE.
 * @param box the dialog's own lines
 */
export function trustPrompt(box: readonly string[]): PanePrompt | null {
  if (box.every((line) => !TRUST_QUESTION.test(line))) return null;
  const directory = askedDirectory(box);
  return { kind: "trust", dir: directory, firstLine: trustSentence(directory) };
}

/**
 * The directory a trust dialog names: the text after its heading, or the lines under it, joined, since a pane wraps a long path. A path holds no space here, so the first line that does
 * (the question) ends it, as does a blank line after it. Null when the pane shows no heading or nothing under it. PURE.
 * @param lines the dialog's own lines
 */
function askedDirectory(lines: readonly string[]): string | null {
  const heading = lines.findLastIndex((line) => NEW_DIRECTORY.test(line));
  if (heading === -1) return null;
  const inline = NEW_DIRECTORY.exec(lines[heading])?.[1].trim() ?? "";
  const parts = directoryParts(inline, lines.slice(heading + 1));
  return parts.length === 0 ? null : parts.join("");
}

/**
 * The parts a new-directory prompt names: its inline text, then each line the steps take. PURE.
 * @param inline the text named on the heading's own line
 * @param below the lines after the heading
 */
function directoryParts(inline: string, below: readonly string[]): string[] {
  const parts = inline === "" ? [] : [inline];
  for (const line of below) {
    if (directoryStep(line, parts.length) === "take") parts.push(line);
    else if (directoryStep(line, parts.length) === "stop") break;
  }
  return parts;
}

function directoryStep(line: string, taken: number): "skip" | "take" | "stop" {
  if (line === "" && taken === 0) return "skip";
  return line === "" || /\s/.test(line) || isFrame(line) ? "stop" : "take";
}
