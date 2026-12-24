// @ts-check
import { diffLines } from "../board-view/ticket-change.ts";
import { diffText } from "../brief-text/brief-ticket-text.ts";
import { decisionsOf } from "./ticket-decisions.ts";

/**
 * The lines of a ticket's Decisions that changed: the new ones (`added`, which the pull requests must meet), the old ones that are gone, and the change as a `diff` block with the lines around it. The Decisions are the sections headed Decisions or Behaviour, and the lines that mark themselves as the chairman's.
 */
export type DecisionsChange = Readonly<{ added: readonly string[]; removed: readonly string[]; diff: string }>;

/** The new and the gone lines of a change, which is all that says what kind of entries it adds. */
type ChangedLines = Pick<DecisionsChange, "added" | "removed">;

/** The words a brief opens with when the Decisions changed (A11-305): make the pull requests meet them, or reply quoting why they already do. */
export const DECISIONS_CHANGED = "The ticket's Decisions changed: make the pull requests meet them, or reply quoting why they already do.";

/** The most lines the unmet-quote refusal names, so a long decision does not fill the hook's reply. */
const NAMED_MISSES = 5;

const HEADING = /^#{1,6}\s/;

/**
 * What changed in the Decisions of a ticket between its description `before` and `after`, or null when they read the same. A line of spacing is no change. A ticket with no Decisions before has all of them added; one with none now has all of them removed. PURE.
 * @param before the ticket's description before the change
 * @param after the ticket's description after the change
 */
export function decisionsChange(before: string | null | undefined, after: string | null | undefined): DecisionsChange | null {
  const was = decisionsOf(before) ?? "";
  const now = decisionsOf(after) ?? "";
  if (was === now) return null;
  const changed = diffLines(was, now).filter(({ kind, text }) => kind !== "same" && text.trim() !== "");
  if (changed.length === 0) return null;
  const lines = (kind: "added" | "removed"): string[] => changed.filter((line) => line.kind === kind).map(({ text }) => text.trim());
  return { added: lines("added"), removed: lines("removed"), diff: diffText(was, now) };
}

/**
 * Whether the change asks for work: it adds a line that is not the board's own record of a link ({@link recordsLinksOnly}). A decision taken out leaves nothing for a pull request to meet. PURE. A decision added to a ticket is work for its open pull requests, since a round that is not told of it finds no new feedback; the board starts a round for such lines, and the first-merge-flow card waits while one is unanswered.
 * @param change the change to the Decisions, or null when none was made
 */
export const asksForWork = (change: DecisionsChange | null): change is DecisionsChange => change !== null && change.added.length > 0 && !recordsLinksOnly(change);

/** A decision's own words, after its list mark and its bold label (`* **Decision:** `): a decision asks for a re-plan when they start with `Re-plan`, in any case and with or without the hyphen. */
const REPLAN_ASK = /^\s*(?:(?:[-*+]|\d+[.)])\s+)?(?:\*\*(?:[^*\n]+:\*\*\s*)?)?re-?plan\b/i;

/**
 * Whether any of the `added` lines of a Decisions change asks for the plan to be written again (HEY-248): it starts with `Re-plan`. The board cannot judge from other wording whether a decision changes a plan step. PURE.
 * @param added the new lines of the Decisions
 */
export const asksForReplan = (added: readonly string[]): boolean => added.some((line) => REPLAN_ASK.test(line));

/** The words the board opens a decision with when it records why a run was started past its overlap (HEY-297). */
export const START_ANYWAY_MARK = "Start anyway:";

/** The words the board opens a decision with when it records a `blocks` or `related` link (HEY-365). */
export const LINK_MARK = "Linked:";

/** The words the board opens a decision with when it records that it removed a `blocks` or `related` link (HEY-365). */
export const UNLINK_MARK = "Unlinked:";

/**
 * An entry that opens with the board's `mark`, after an optional list mark and bold label. PURE.
 * @param mark the board's fixed words, with no character a pattern reads as anything but itself
 */
const entryOpeningWith = (mark: string): RegExp => new RegExp(String.raw`^\s*(?:(?:[-*+]|\d+[.)])\s+)?(?:\*\*(?:[^*\n]+:\*\*\s*)?)?${mark}`);

const START_ANYWAY_ENTRY = entryOpeningWith(START_ANYWAY_MARK);
const LINK_ENTRY = entryOpeningWith(`(?:${LINK_MARK}|${UNLINK_MARK})`);
const DECISIONS_ENTRY_HEADING = /^#{1,6}\s+Decisions\b/;

/**
 * Whether a `change` of the Decisions alone leaves a run's plan standing: it only records a Start anyway or links, or the run has merged plan steps (`mergedSteps` of them) and no new decision asks for a re-plan (HEY-248). PURE.
 * @param change the change to the Decisions, or null when none was made
 * @param mergedSteps how many of the run's plan steps are merged
 */
export const keepsPlan = (change: DecisionsChange | null, mergedSteps: number): boolean => recordsStartAnywayOnly(change) || recordsLinksOnly(change) || (mergedSteps > 0 && !asksForReplan(change?.added ?? []));

/**
 * Whether the `change` only records why the run was started past its overlap (HEY-297), every new entry opening with {@link START_ANYWAY_MARK}. Such a decision changes nothing the plan says, so it plans no run again. PURE.
 * @param change the change to the Decisions, or null when none was made
 */
export const recordsStartAnywayOnly = (change: DecisionsChange | null): boolean => addsOnly(change, START_ANYWAY_ENTRY);

/**
 * Whether the `change` only adds entries of one kind: nothing was taken out, and every new line but an entry's own `## Decisions (...)` heading is an `entry`. PURE.
 * @param change the change to the Decisions, or null when none was made
 * @param entry what each new line must match
 */
function addsOnly(change: ChangedLines | null, entry: RegExp): boolean {
  if (change === null || change.removed.length > 0) return false;
  const entries = change.added.filter((line) => !DECISIONS_ENTRY_HEADING.test(line));
  return entries.length > 0 && entries.every((line) => entry.test(line));
}

/**
 * Whether the `change` only records links the board made or removed (HEY-365), every new entry opening with {@link LINK_MARK} or {@link UNLINK_MARK}. A link asks the run's worker for nothing: the ticket it blocks waits through the tracker's relation. PURE.
 * @param change the change to the Decisions, or null when none was made
 */
export const recordsLinksOnly = (change: ChangedLines | null): boolean => addsOnly(change, LINK_ENTRY);

/**
 * The brief's first section when the Decisions changed (A11-305): the instruction, the lines that differ, and what a reply that disputes the change must hold. PURE.
 * @param change the change to the Decisions
 */
export function decisionsChangedSection(change: DecisionsChange): string {
  return `## The ticket's Decisions changed

${DECISIONS_CHANGED}

These lines of the ticket's Decisions differ from the text your last round read:

${change.diff}

${change.added.length === 0 ? "A decision was taken out; nothing is added for the pull requests to meet.\n\n" : ""}A reply that says the pull requests already meet the change quotes the new lines above, word for word, and says why each is met. The Stop hook refuses a \`reviewed\` that pushed nothing and does not quote them in your final message.
`;
}

/**
 * The text of a line as it is compared when a reply quotes it: its list, quote and heading marks off, its spacing and case ignored. PURE.
 * @param text the line as written
 */
const plain = (text: string): string => text.replace(/^\s*(?:>\s*)*(?:[-*+]\s+|\d+[.)]\s+|#{1,6}\s+)?/, "").replace(/[`*_]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * The new lines `reply` does not quote, each as written in the ticket. A reply is searched with its quote marks, backticks and spacing ignored. PURE.
 * @param added the new lines of the Decisions
 * @param reply the reply to check
 */
export function unquotedLines(added: readonly string[], reply: string): string[] {
  const haystack = plain(reply.split("\n").map((line) => line.replace(/^\s*(?:>\s*)+/, "")).join(" "));
  return linesToQuote(added).filter((line) => !haystack.includes(plain(line)));
}

/**
 * The lines of the change a reply must quote: the new ones, headings aside (a heading only names the entry), or the headings when that is all there is. PURE.
 * @param added the new lines of the Decisions
 */
export function linesToQuote(added: readonly string[]): string[] {
  const body = added.filter((line) => !HEADING.test(line.trim()));
  return body.length > 0 ? body : [...added];
}

/**
 * The refusal of a reply that quotes too little of the change, naming the first lines it left out. PURE.
 * @param missed the new lines the reply does not quote
 */
export function missingQuoteAsk(missed: readonly string[]): string {
  const named = missed.slice(0, NAMED_MISSES).map((line) => `> ${line}`).join("\n");
  const more = missed.length > NAMED_MISSES ? `\n(and ${missed.length - NAMED_MISSES} more)` : "";
  return `${DECISIONS_CHANGED} Your \`reviewed\` pushed nothing, and your final message does not quote these new lines of the Decisions:\n\n${named}${more}\n\nEither make the pull requests meet them, commit and push, or end with a message that quotes each line and says why the pull requests already meet it.`;
}

/** How much of a reply must be its own words, once the quoted lines are taken out of it, for it to say why the pull requests meet the change: a sentence. */
const REASON_CHARS = 40;

/**
 * Whether `reply` says something beyond the lines it quotes: the reason the pull requests already meet them. PURE.
 * @param added the new lines of the Decisions
 * @param reply the reply to check
 */
export function saysWhy(added: readonly string[], reply: string): boolean {
  const rest = linesToQuote(added).reduce((left, line) => left.split(plain(line)).join(" "), plain(reply.split("\n").map((line) => line.replace(/^\s*(?:>\s*)+/, "")).join(" ")));
  return rest.replace(/[^\p{L}\p{N}]+/gu, " ").trim().length >= REASON_CHARS;
}

/** The refusal of a reply that quotes the new lines and gives no reason for them. PURE. */
export const missingReasonAsk = `${DECISIONS_CHANGED} Your \`reviewed\` pushed nothing, and your final message quotes the new lines but does not say why the pull requests already meet them. Say, for each line, which part of the diff, the description or the tests meets it, or make the pull requests meet it, commit and push.`;
