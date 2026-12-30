/**
 * Refuses a row's `## Open-check` when it asserts what a command prints without a pasted run that shows the output under the command.
 */
import { extractLabeledSection } from "../../region-paths/labeled-section.ts";

/**
 * A sentence in an Open-check that ASSERTS what the command prints. `Prints \`0\` today`, `returns 3`,
 * `reads 7`, `-> 0`. It is about CLAIMS rather than output, because some rows' checks are a command whose meaning the reader judges, and mandating output would refuse those.
 */
const ASSERTS_AN_OUTPUT = /\b(?:prints?|returns?|reads?|outputs?|gives?|yields?)\b[^.\n]{0,40}?[`'"]?-?\d/i;

/** A line that looks like something being RUN rather than something it printed. */
const LOOKS_LIKE_A_COMMAND = /^\s*(?:\$\s+)?(?:pnpm|npx|npm|node|git|gh|grep|rg|sed|awk|cat|ls|find|python3?|bash|sh)\b/;

/**
 * A `$ ` prompt marks a command whatever its first word: the paste's own prompt is evidence that the line was typed. The allowlist still recognises an unprompted command.
 */
const PROMPTED_COMMAND = /^\s*\$\s+\S/;

/**
 * A transcript counts only if it was pasted from a run, and adjacency is the closest property a check can read: a figure from the run sits under its command, and a reconstructed one usually does not.
 * It cannot tell a real transcript from an invented adjacent one. It refuses the defect that actually happened, an assertion with no transcript, or one pasted somewhere else.
 * @param body the row's body
 */
export function openCheckTranscriptRefusal(body: string): string | null {
  const section = extractLabeledSection(body, "Open-check");
  if (section === null) return null;
  const prose = section.replaceAll(/```[\s\S]*?```/g, " ");
  if (!ASSERTS_AN_OUTPUT.test(prose) || hasAdjacentTranscript(section)) return null;
  return "REFUSING to file -- the `## Open-check` section ASSERTS what the command prints, and no "
    + "transcript in it shows a command with its output directly underneath. Paste the run: the command "
    + "on one line and what it printed on the next, in one fenced block. A transcript is only a "
    + "transcript if it was pasted FROM A RUN -- a claim reconstructed from what you expect the command "
    + "to say is the defect this refuses, and it has cost this repo eleven rows in one day.";
}

/**
 * Is there a transcript in `section` whose output sits directly under its command? A check that only looked for a command and a number in the block would bless a reconstructed transcript, so the output must sit under the command.
 * @param section the Open-check section's text
 */
function hasAdjacentTranscript(section: string): boolean {
  const fences = section.match(/```[\s\S]*?```/g) ?? [];
  for (const fence of fences) {
    if (hasFenceAdjacentPair(fence)) return true;
  }
  return false;
}

/**
 * Two commands in a row are two commands, and a command on a fence's last line printed nothing, so only a command followed by a non-command line counts.
 * @param fence the fence's text, its ticks included
 */
function hasFenceAdjacentPair(fence: string): boolean {
  const lines = fence.split("\n").slice(1, -1).filter((line) => line.trim() !== "");
  for (let lineIndex = 0; lineIndex < lines.length - 1; lineIndex += 1) {
    if (isCommandLine(lines[lineIndex]) && lines[lineIndex + 1] !== undefined && !isCommandLine(lines[lineIndex + 1])) return true;
  }
  return false;
}

/**
 * @param line the line, or undefined past the end
 */
function isCommandLine(line: string | undefined): boolean {
  return line !== undefined && (PROMPTED_COMMAND.test(line) || LOOKS_LIKE_A_COMMAND.test(line));
}
