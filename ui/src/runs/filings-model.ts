import { foundByWords, moreLikeIt, whyWords } from "../../../src/ticket-mode/board-filing/held-words.ts";
import type { FilingGroupView } from "../api/types.ts";

/** One held filing as the page draws it: the title, why it is held, who found it, and the others like it. */
export type FilingRow = Readonly<{ id: string; title: string; why: string; foundBy: string; more: string }>;

/** The held filings in the two groups the page draws: those a person decides, and those that wait. */
export type FilingSections = Readonly<{ needsYou: readonly FilingRow[]; waiting: readonly FilingRow[] }>;

/**
 * The row of a group of held filings, in the board's words.
 * @param group the held filings that say one thing
 */
const rowOf = (group: FilingGroupView): FilingRow => ({
  id: group.id, title: group.title, why: whyWords(group.why, group.escalation), foundBy: `found by ${foundByWords(group.members[0]?.runKey ?? null)}`, more: moreLikeIt(group.members),
});

/**
 * The held groups of `groups` in the page's two sections: "Needs you" for a finding held for an escalation item, "Findings waiting" for the rest. A group a person has released or dismissed is not held, and is left out.
 * @param groups what `GET /api/filings` listed
 */
export function sectionsOf(groups: readonly FilingGroupView[]): FilingSections {
  const held = groups.filter(({ state }) => state === "held");
  return { needsYou: held.filter(({ why }) => why === "escalation").map(rowOf), waiting: held.filter(({ why }) => why !== "escalation").map(rowOf) };
}

/**
 * The line of the row: why it is held, who found it, and the others like it.
 * @param row the held filings that say one thing, as the page words them
 */
export const metaOf = (row: FilingRow): string => [row.why, row.foundBy, row.more].filter((part) => part !== "").join(" · ");
