// @ts-check
/**
 * The refusal of a Done-when item that no engineer can finish from claim to merge, with the split it offers.
 * Pure, as is everything in `unsplit-done-when/`: no network call and no `gh`, and the clock and the label list arrive as arguments.
 */
import { ANSWER_PREFIX } from "../project/project-vocabulary.ts";
import type { FilingOptions, UnfinishableItem } from "./unsplit-done-when.types.ts";
import { isAlreadyData } from "./unsplit-done-when/already-data.ts";
import { doneWhenItems } from "./unsplit-done-when/done-when-items.ts";
import { postMergeActEvidence } from "./unsplit-done-when/post-merge-act.ts";
import { classifyWait } from "./unsplit-done-when/unfinishable-waits.ts";

/**
 * THE REFUSAL, with the split offered: for each item, the exact second row's Done-when and the data it carries. `null` means proceed.
 * A Done-when item that no engineer can finish from claim to merge is a different row, so the filing refuses it and offers the split, because a row whose item cannot be finished is claimed and then held idle.
 * @param body the row's body
 * @param options the filing clock and what the row already declares
 * @param options.now the filing clock
 * @param options.declared the blocked-by edges and labels the filing was given
 */
export function unsplitDoneWhenRefusal(body: string, options: FilingOptions = {}): string | null {
  const items = unfinishableItems(body, options);
  if (items.length === 0) return null;
  const lines = items.map((item, i) => `  ${i + 1}. [${item.kind}: \`${item.evidence}\`] "${item.text}"\n`
    + `     SECOND ROW's Done-when: "${item.text}"\n     it carries: ${carriedData(item)}.`);
  return `row-file: REFUSING to file -- ${items.length} Done-when item(s) name something no engineer can finish from claim to merge (a future time, a seat's or the chairman's act, `
    + "another row's outcome, or an act that needs the merged result), so the row would be claimed and then held idle on it (READY MEANS FINISHABLE; worker-3870 sat on #3870, #4438 and #4441 were held 10.5 h):\n"
    + `${lines.join("\n")}\n`
    + "File each as its OWN row with that Done-when and the data above, and take the item out of THIS row's Done-when (or put the wait on THIS row as data: a `Not-before:`, a "
    + `\`Waiting-for:\`, a \`Waits-on-done-when:\`, a \`--blocked-by\` edge, an \`${ANSWER_PREFIX}<session>\` label). A row that only CITES a row, a seat or a date is not refused. Nothing was filed.`;
}

/**
 * What the SECOND row would carry for this item: the data that makes the wait the gate's.
 * @param item the unfinishable item
 */
function carriedData(item: UnfinishableItem): string {
  if (item.kind === "future-time") return notBeforeLine(item.evidence);
  if (item.kind === "seat-act") return `the owner label: \`${ANSWER_PREFIX}<session>\` for a seat's act (removing it IS the answer)`;
  if (item.kind === "post-merge-act") {
    return "`--blocked-by <the build row>` (and `Waits-on-done-when: <build>.<k>` when it has several done-whens): file the build row, with the code and without this item; "
      + "the verify row follows it, so the act is taken after the merge by the row that was filed to take it";
  }
  const [row] = item.rows;
  return `\`--blocked-by ${row}\` (and \`Waits-on-done-when: ${row}.<k>\` when #${row} has several done-whens), or a \`Waiting-for: closed|merged #${row}\` line`;
}

function notBeforeLine(evidence: string): string {
  const absolute = /^\d{4}-\d{2}-\d{2}/.test(evidence) ? evidence : "<YYYY-MM-DDTHH:MM:SSZ the wait ends>";
  const stamp = absolute.includes("T") || absolute.startsWith("<") ? absolute : `${absolute}T00:00:00Z`;
  return `a \`Not-before: ${stamp}\` line (seconds and the \`Z\` are required)`;
}

/**
 * Every Done-when item the row cannot finish through and does not already carry as data. `[]` is a row that is finishable as written.
 * @param body the row's body
 * @param options the filing clock and what the row already declares
 * @param options.now the filing clock
 * @param options.declared the blocked-by edges and labels the filing was given
 */
export function unfinishableItems(body: string, { now = new Date(), declared = {} }: FilingOptions = {}): UnfinishableItem[] {
  const items: UnfinishableItem[] = [];
  for (const text of doneWhenItems(body)) {
    const item = unfinishableItem(text, body, { now, declared });
    if (item) items.push(item);
  }
  return items;
}

function unfinishableItem(text: string, body: string, options: Required<FilingOptions>): UnfinishableItem | null {
  const act = postMergeActEvidence(text);
  const found = classifyWait(text, options.now) ?? (act === null ? null : { kind: "post-merge-act" as const, evidence: act, rows: [] });
  return found && !isAlreadyData(found, { body, declared: options.declared }) ? { text, ...found } : null;
}
