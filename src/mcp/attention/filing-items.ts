// @ts-check
/**
 * `needs_attention`'s held filings (HEY-160): one item for each group of held filings (`ticket-mode/board-filing/held.ts`), where the board's signals have one for each filing. Four workers who found that the agents host's pnpm 12 breaks
 * `installed-layout.test.ts` are one item, with the tools that release or dismiss all four. A finding held for an escalation item is a person's, and goes under needs you; the rest wait.
 */
import { whyWords } from "../../ticket-mode/board-filing/held-words.ts";
import type { FilingGroupView, FilingsView } from "../../ticket-mode/board-filing/route.types.ts";
import type { AttentionItem } from "../needs-attention.types.ts";

/**
 * `items` with the held filings of `filings` in place of the board's `filing-held` signals: one item for each group. The signals stay when the held filings could not be read (null), a board older than them or a failed read. PURE.
 * @param items every item
 * @param filings what `GET /api/filings` answered, or null when it could not be read
 */
export function withGroupedFilings(items: readonly AttentionItem[], filings: FilingsView | null): AttentionItem[] {
  if (filings === null) return [...items];
  return [...items.filter(({ kind }) => kind !== "filing-held"), ...filings.groups.filter(({ state }) => state === "held").map(itemOf)];
}

/**
 * The item for one group of held filings: in needs you when it is held for an escalation item, else findings waiting. PURE.
 * @param group the held filings that say one thing
 */
const itemOf = (group: FilingGroupView): AttentionItem => ({
  kind: "filing-held", key: null, target: group.id, since: group.since, lane: group.why === "escalation" ? "needs-you" : "findings-waiting",
  reason: `${whyWords(group.why, group.escalation)}: would file "${group.title}"${moreWords(group)}`, act: actOf(group),
});

/**
 * The runs of the group's other members, as "; 3 more like it from HEY-110, HEY-128, HEY-130", or nothing for a group of one. PURE.
 * @param group the held filings that say one thing
 */
function moreWords(group: FilingGroupView): string {
  const rest = group.members.slice(1);
  if (rest.length === 0) return "";
  return `; ${rest.length} more like it from ${new Set(rest.map(({ runKey }) => (runKey === null ? "the board" : runKey))).values().toArray().join(", ")}`;
}

/**
 * What acts on a group: the tools that release or dismiss it, by its id; a filing sent to another board is only dismissed. PURE.
 * @param group the held filings that say one thing
 */
function actOf(group: FilingGroupView): string {
  const dismiss = `filing_dismiss(id: "${group.id}", reason: "…", confirm: true) drops it`;
  if (group.why === "writer") return `no board action: the board hands it to the ticket writer once that has room; ${dismiss}`;
  return group.why === "moved" ? dismiss : `filing_release(id: "${group.id}", confirm: true) files it now; ${dismiss}`;
}
