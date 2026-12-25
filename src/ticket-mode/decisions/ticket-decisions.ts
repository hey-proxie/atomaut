// @ts-check
/** A heading of level 2 to 4 whose text starts with `Decisions` or `Behaviour`: the group is the hashes, which give its level. */
const DECISION_HEADING = /^(#{2,4})\s+(?:decisions|behaviou?r)\b/i;
const ANY_HEADING = /^(#{1,6})\s/;
/** A code fence's opening or closing line: the group is its marker. */
export const FENCE = /^\s*(```|~~~)/;
export const DECISIONS_HEADING = /^#{2,4}\s+decisions\s*(?:\(.*\))?\s*$/i;
const CHAIRMAN_DECISION = /chairman['’]s decision|the chairman decided|decided by the chairman/i;

/** One line of a description, and whether a code fence holds it (a fence's own opening and closing lines are held). */
export type Line = Readonly<{ text: string; fenced: boolean }>;

/**
 * The ticket's explicit decisions, as the ticket words them, or null when it has none (or no description): every `Decisions` or `Behaviour` section, heading included and running to the next heading of its own
 * level or a higher one, and every other line that marks a chairman's decision. Each comes once, in the order the ticket has them, apart by a blank line. PURE.
 * The reviewer cannot read linearly, so a decision the ticket states for this change binds it ahead of the reviewer's general rules.
 * @param description the ticket's description, as written
 */
export function decisionsOf(description: string | null | undefined): string | null {
  if (!description) return null;
  const once = [...new Set(quotedDecisions(linesOf(description)))];
  return once.length === 0 ? null : once.join("\n\n");
}

function quotedDecisions(lines: readonly Line[]): string[] {
  const quoted: string[] = [];
  let at = 0;
  while (at < lines.length) {
    at = readDecisionAt(lines, at, quoted);
  }
  return quoted;
}

function readDecisionAt(lines: readonly Line[], at: number, quoted: string[]): number {
  const { text, fenced } = lines[at];
  const heading = fenced ? null : DECISION_HEADING.exec(text);
  if (heading !== null) {
    quoted.push(sectionText(lines, at, heading[1].length));
    return sectionEnd(lines, at, heading[1].length);
  }
  if (!fenced && CHAIRMAN_DECISION.test(text)) quoted.push(text.trim());
  return at + 1;
}

function sectionText(lines: readonly Line[], from: number, level: number): string {
  return lines.slice(from, sectionEnd(lines, from, level)).map((line) => line.text).join("\n").trim();
}

/**
 * `description` with each section headed `Decisions` taken out, outside code fences, up to the next heading of its own level or a higher one, and the blank lines it leaves collapsed to one (HEY-248). `Behaviour` sections stay: a change there is a change to
 * what the plan builds. Two descriptions that differ only in their Decisions come out the same. PURE.
 */
export function withoutDecisions(description: string): string {
  const lines = linesOf(description);
  const dropped = new Set(lines.flatMap((line, at) => (!line.fenced && DECISIONS_HEADING.test(line.text) ? span(at, sectionEnd(lines, at, ANY_HEADING.exec(line.text)?.[1].length ?? 2)) : [])));
  return lines.filter((_, at) => !dropped.has(at)).map(({ text }) => text.trimEnd()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** The numbers from `from` up to, not including, `to`. PURE. */
export const span = (from: number, to: number): number[] => Array.from({ length: to - from }, (_, offset) => from + offset);

/**
 * The index past the last line of the section whose heading is at `from`: the next heading of its own level or a higher one, outside a fence. PURE.
 * @param lines the description's lines, each marked with whether a fence holds it
 * @param from the index of the section's heading line
 * @param level the heading level of the section, from 1 to 6
 */
export function sectionEnd(lines: readonly Line[], from: number, level: number): number {
  const next = lines.findIndex(({ text, fenced }, at) => at > from && !fenced && (ANY_HEADING.exec(text)?.[1].length ?? Infinity) <= level);
  return next === -1 ? lines.length : next;
}

/** The lines of `description`, each marked with whether a code fence holds it. PURE. */
export function linesOf(description: string): Line[] {
  let inFence = false;
  return description.split("\n").map((text) => {
    const edge = FENCE.test(text);
    const fenced = inFence || edge;
    if (edge) inFence = !inFence;
    return { text, fenced };
  });
}

/**
 * Whether the description has a section headed `Decisions`, outside a code fence: the heading form {@link decisionsOf} reads, without `Behaviour` and the chairman's one-line decisions (A11-250). PURE.
 * @param description the ticket's description, or null or undefined when it has none
 */
export const hasDecisionsSection = (description: string | null | undefined): boolean =>
  !!description && linesOf(description).some(({ text, fenced }) => !fenced && DECISIONS_HEADING.test(text));

/** How many `**Decision:**` entries the `Decisions` sections of `description` hold, outside code fences (HEY-207): a write of one more that the tracker holds raises it. PURE. */
export function decisionEntryCount(description: string): number {
  const lines = linesOf(description);
  const within = new Set(lines.flatMap((line, at) => (!line.fenced && DECISIONS_HEADING.test(line.text) ? span(at, sectionEnd(lines, at, ANY_HEADING.exec(line.text)?.[1].length ?? 2)) : [])));
  return lines.filter(({ text, fenced }, at) => within.has(at) && !fenced && text.includes("**Decision:**")).length;
}

/** The phrases that claim a person decided something, in any case: the chairman's own marker, and the ways a reply words it ("the chairman said", "per the chairman", "decided by the chairman"). */
const DECISION_CLAIM = /chairman['’]s decision|\bthe chairman (?:decided|said|answered|confirmed|chose|ruled)|\bper the chairman|\bdecided by (?:the )?chairman/i;

/** "decided by" and a person's name, which is capitalised: "decided by ADR-12" and "decided by design" name no person. */
const DECIDED_BY_NAME = /\b[Dd]ecided by [A-Z][a-z]+\b/;

/**
 * Which of `texts` (the replies a re-review quotes, and the lines the pull request body gained) claim that a person decided something without linking the ticket (A11-250): each is returned as written. A claim is
 * supported only by a link to the ticket's decisions, so `ticketUrl` is the ticket's address, or null (or empty) when the ticket records no decision at all and nothing can support a claim. The link is the ticket's `/issue/<KEY>`
 * path, so the address with or without the tracker's slug counts. PURE.
 */
export function unsupportedClaims(texts: readonly string[], ticketUrl: string | null): string[] {
  const linked = ticketUrl ? ticketUrl.replace(/^(.*\/issue\/[^/\s]+).*$/, "$1").toLowerCase() : null;
  return texts.filter((text) => (DECISION_CLAIM.test(text) || DECIDED_BY_NAME.test(text)) && (linked === null || !text.toLowerCase().includes(linked)));
}
