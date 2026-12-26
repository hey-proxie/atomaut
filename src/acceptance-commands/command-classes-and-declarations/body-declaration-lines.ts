/**
 * The `History:` and `Hand-run:` declarations a body makes, the pasted `Hand-run output` evidence under its heading, and the section header lines that end a block.
 */
import { ACCEPTANCE_FIELD } from "../../project/project-vocabulary.ts";
import type { EvidenceState, EvidenceStep, HandRunOutputHeader } from "./body-declaration-lines.types.ts";

/**
 * A bare line that tells this PR's checkout to deepen before anything else runs. Bold is accepted, as it is for the other field markers, since a bold `**History: full**` would otherwise be taken as a command. It is anchored at both ends, so a command such as `node scripts/x.mjs --History: full-run` stays a command.
 */
export const HISTORY_FULL_PATTERN = /^\s*(?:\*\*|__)?History:\s*full(?:\*\*|__)?\s*$/im;

/**
 * A near-miss such as `History: shallow` is neither honoured nor a command, since taking it as one would refuse something the author did not do.
 */
const HISTORY_ISH_PATTERN = /^\s*(?:\*\*|__)?History\s*:/i;

/**
 * The `Hand-run:` declaration is a body field, since the PR body is where `pr-open` reads it and no template applies there. A reason is required, because who runs the command and why a runner cannot is what a reader needs, and a bare form would become the flag people add to turn a red check green. Only horizontal whitespace is allowed, since `\s` matches a newline and would let the pattern capture a following fenced command.
 */
const HAND_RUN_PATTERN = /^[^\S\r\n]*(?:\*\*|__)?Hand-run:[^\S\r\n]*(?:\*\*|__)?[^\S\r\n]*(\S[^\r\n]*?)[^\S\r\n]*$/im;

/**
 * A near-miss such as a bare `Hand-run:` is neither honoured nor a command, for the same reason as a near-miss `History:`.
 */
const HAND_RUN_ISH_PATTERN = /^\s*(?:\*\*|__)?Hand-run\s*:/i;

/**
 * Is this line a declaration rather than a command, recognised or near-miss? One function keeps the caller's complexity within the gate.
 * @param trimmed the line, trimmed
 */
export function isDeclarationLine(trimmed: string): boolean {
  return isHistoryDeclarationLine(trimmed) || isHandRunDeclarationLine(trimmed);
}

/**
 * @param trimmed the line, trimmed
 */
function isHandRunDeclarationLine(trimmed: string) {
  return HAND_RUN_PATTERN.test(trimmed) || HAND_RUN_ISH_PATTERN.test(trimmed);
}

/**
 * A recognised declaration is honoured from the whole body, so taking it as a command is pure loss. A near-miss must not also end the scan as a command, since that would report every command as refused and hide the real refusal.
 * @param trimmed the line, trimmed
 */
function isHistoryDeclarationLine(trimmed: string): boolean {
  return HISTORY_FULL_PATTERN.test(trimmed) || HISTORY_ISH_PATTERN.test(trimmed);
}

/**
 * The reason the Acceptance is run by hand, or null. It is returned rather than a boolean, because every message this declaration produces quotes it.
 *
 * The capture is greedy and a trailing marker is trimmed, since a lazy capture would eat a reason that ends in emphasis. The emptiness test is on the normalized reason, since `**Hand-run: **` matches and the strip empties it; two readers would otherwise disagree about one body, so an empty reason counts as no declaration.
 * @param body the row or PR body
 */
// eslint-disable-next-line unicorn/prefer-default-parameters -- null is a value callers pass, and a default parameter would leave it as null rather than reading it as ""
export function handRunDeclaration(body: string | null | undefined): string | null {
  const match = HAND_RUN_PATTERN.exec(body ?? "");
  if (!match) return null;
  const reason = match[1].replace(/\s*(?:\*\*|__)\s*$/, "").trim();
  return reason === "" ? null : reason;
}

/**
 * The output a declared hand-run asserts somebody produced: the text under the body's `Hand-run output` section, or null when there is none. Only the presence of text under the heading is checked. Nothing in this job holds the credential to re-run the command, and matching the command string would refuse correct pastes and pass empty ones.
 *
 * Every heading is read, not only the first, because two pasted runs are not a question of which one to run. A section ends at the next markdown heading or another field's bare header.
 * @param body the row or PR body
 */
// eslint-disable-next-line unicorn/prefer-default-parameters -- null is a value callers pass, and a default parameter would read it as the text "null" rather than as ""
export function handRunEvidence(body: string | null | undefined): string | null {
  const collected = evidenceLinesOf(String(body ?? "").split(/\r\n|\r|\n/));
  const text = collected.join("\n");
  return isSomethingPasted(text) ? text.trim() : null;
}

function evidenceLinesOf(lines: string[]): string[] {
  let state: EvidenceState = { inside: false };
  return lines.flatMap((line) => {
    const step = evidenceStep(line, state);
    state = step.state;
    return step.lines;
  });
}

function evidenceStep(line: string, state: EvidenceState): EvidenceStep {
  const trimmed = line.trim();
  const header = handRunOutputHeader(trimmed);
  if (header.matched) return { lines: header.inline === "" ? [] : [header.inline], state: { inside: true } };
  const stillInside = state.inside && !(/^#{1,6}\s/.test(trimmed) || isSectionHeaderLine(trimmed));
  return { lines: stillInside ? [line] : [], state: { inside: stillInside } };
}

/**
 * Both the heading and the bold plain form are accepted, since an unrecognised spelling would read as a refusal about something the author did not do.
 */
const HAND_RUN_OUTPUT_HEADING = /^#{1,6}\s+Hand-run\s+output\b/i;

const HAND_RUN_OUTPUT_PLAIN = /^(?:\*\*|__)?Hand-run\s+output:(?:\*\*|__)?/i;

/**
 * Is this line the evidence section's header, and does it carry evidence on its own line? A heading's trailing text is a title, not content, so a dated heading is not its own evidence. The plain form's colon is required, so anything after it is content.
 * @param trimmed the line, trimmed
 */
function handRunOutputHeader(trimmed: string): HandRunOutputHeader {
  if (HAND_RUN_OUTPUT_HEADING.test(trimmed)) return { matched: true, inline: "" };
  const plain = HAND_RUN_OUTPUT_PLAIN.exec(trimmed);
  if (!plain) return { matched: false, inline: "" };
  return { matched: true, inline: trimmed.slice(plain[0].length).replace(/(?:\*\*|__)\s*$/, "").trim() };
}

/**
 * Is there anything under the heading that a human typed? Fences and HTML comments are not content: a heading over an empty fence, or over a template's hidden guidance, has pasted nothing.
 * @param text the text under the heading
 */
function isSomethingPasted(text: string): boolean {
  return text.replaceAll(/<!--[\s\S]*?-->/g, "").split(/\r\n|\r|\n/)
    .some((line) => line.trim() !== "" && !line.trimStart().startsWith("```"));
}

/**
 * The field names that start a section. They are shared by the header pattern and the stop pattern, so the two cannot disagree. A bare `Refutation:` line must end an open `Acceptance:` block, or its commands would be swallowed as more acceptance commands.
 */
const SECTION_FIELD_NAMES = [ACCEPTANCE_FIELD, "Refutation", "Mutation"];

/**
 * Is this line another section's bare header? It is one predicate, so the block end and the loop cannot disagree about what ends a block. `Hand-run output` has its own predicate, since its name has a space and the pattern built from the list would demand exactly one, and a bare `**Hand-run output:**` line ends an open `Acceptance:` block rather than being read as a command.
 * @param trimmed the line, trimmed
 */
export function isSectionHeaderLine(trimmed: string): boolean {
  return handRunOutputHeader(trimmed).matched
    || SECTION_FIELD_NAMES.some((name) => new RegExp(String.raw`^(?:\*\*|__)?${name}:(?:\*\*|__)?`, "i").test(trimmed));
}
