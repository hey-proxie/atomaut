/**
 * The class-repeat reading: a closed row that repeats a failure class under one `class:<id>` label means that class's guard failed, and this reads it once per class each tick.
 */
import { SIGNALS, clear, unknown, type Reading } from "./thresholds.ts";
import { CLASS_REPEAT_WINDOW_MS, FAILURE_CLASSES_PATH, CLASS_LABEL_PREFIX, groupByClass, newestOccurrence, occurrencesOf } from "../failures/class-repeat.ts";

const rowsText = (rows: import("../failures/class-repeat.ts").ClassRow[]): string => rows.map((r) => `#${r.number}`).join(", ");

/**
 * A SECOND CLOSED ROW UNDER ONE `class:<id>` LABEL MEANS THE CLASS'S GUARD FAILED. One reading PER CLASS, so each class has its own
 * discriminator and a class whose offer lapses cannot re-key another's. THE DISCRIMINATOR IS THE CLASS AND ITS NEWEST ROW (`class-repeat/<id>@<number>`): the same newest row is the
 * same order, and a THIRD row is a new newest row and a new offer. A closed row stays closed, so the condition never clears on its own and an order for it would be re-sent every
 * two hours; it is therefore TRIPPED only while the newest instance closed within `CLASS_REPEAT_WINDOW_MS` (see there), and is `clear` after, which is what makes it one offer.
 *
 * WHAT IT WILL NOT DO. A label naming no class in the index is `unknown class`, reported by name and in no way a class (a typo must not invent a repeat, and must not hide one: the row
 * stays unread until relabelled). A refused read of the labels or the file is `unknown`, never "no repeats". An OPEN row is not an instance (`readClassRepeat` lists closed rows only).
 * The detail ends with the instance counts of every class read, so "which class has the most" is printed beside the offer.
 * @param input the tick's instant and the class-repeat fact
 * @param input.now the tick's instant, in epoch milliseconds
 * @param input.classRepeat the closed rows and failure classes read, `null` or `{ unreadable }` for a refused read
 */
export function classRepeatReadings({ now, classRepeat }: { now: number; classRepeat: import("../failures/class-repeat.ts").ClassRepeatFact | null; }): Reading[] {
  const signal = SIGNALS.CLASS_REPEAT;
  if (classRepeat === null) return [unknown(signal, "the closed rows labelled class:<id> could not be read, so no class is known to be free of a repeat")];
  if ("unreadable" in classRepeat) return [unknown(signal, `${classRepeat.unreadable}, so no class is known to be free of a repeat`)];
  const ledger = classRepeat.ledger;
  const groups = groupByClass(classRepeat.index, classRepeat.rows, Array.isArray(ledger) ? ledger : []);
  const ledgerGap = ledger === undefined || Array.isArray(ledger) ? [] : [unknown(signal, `${ledger.unreadable}, so no event kind is known to be free of a repeat`)];
  const undated = groups.flatMap((g) => g.rows).filter((row) => row.closedAt === null);
  if (undated.length > 0) return [unknown(signal, `closed row(s) ${[...new Set(undated.map((r) => `#${r.number}`))].join(", ")} carry a class label and no close time, so their order cannot be read`), ...ledgerGap];
  return [...repeatReadings({ now, filings: classRepeat.filings, groups, signal }), ...ledgerGap];
}

function repeatReadings({ now, filings, groups, signal }: { now: number; filings: Record<string, import("../failures/class-repeat.ts").Filing> | undefined; groups: import("../failures/class-repeat.ts").ClassGroup[]; signal: string; }): Reading[] {
  const strangers = groups.filter((g) => g.entry === null);
  const fresh = groups.filter((g) => g.entry !== null && occurrencesOf(g) >= 2 && now - (newestOccurrence(g).at as number) <= CLASS_REPEAT_WINDOW_MS);
  const covered = fresh.filter((g) => rowCovering(filings, g) !== null);
  const tripped = fresh.filter((g) => !covered.includes(g));
  const beside = [classCountsText(groups), ...(strangers.length > 0 ? [unknownClassText(strangers)] : [])].join("; ");
  if (tripped.length > 0) return tripped.map((g) => classRepeatTripped({ signal, group: g, beside, filing: filings?.[g.id] }));
  if (strangers.length > 0) return [unknown(signal, unknownClassText(strangers))];
  if (covered.length > 0) return [{ ...clear(signal), detail: covered.map((g) => `class \`${g.id}\` repeated and was filed as ${rowCovering(filings, g)}`).join("; ") }];
  return [clear(signal)];
}

function unknownClassText(strangers: import("../failures/class-repeat.ts").ClassGroup[]): string {
  const strangerText = strangers.map((g) => `\`${CLASS_LABEL_PREFIX}${g.id}\` on ${rowsText(g.rows)}`).join("; ");
  return `unknown class (in no way a class, tripping nothing): ${strangerText} (not in ${FAILURE_CLASSES_PATH}: fix the label or add the class)`;
}

/**
 * The row a repeating group's class was already filed as, when that row covers the group's NEWEST occurrence (a later occurrence is a new offer, not covered); else `null`.
 * @param filings the row filed for each class, by class id
 * @param group the repeating class's group
 */
function rowCovering(filings: Record<string, import("../failures/class-repeat.ts").Filing> | undefined, group: import("../failures/class-repeat.ts").ClassGroup): string | null {
  const filing = filings?.[group.id];
  return filing !== undefined && "filed" in filing && filing.covers === newestOccurrence(group).key ? filing.filed : null;
}

/**
 * @param groups the class groups read
 * @returns every class read with its instance count, the most first
 */
function classCountsText(groups: import("../failures/class-repeat.ts").ClassGroup[]): string {
  const counted = groups.filter((g) => g.entry !== null).sort((a, b) => occurrencesOf(b) - occurrencesOf(a) || a.id.localeCompare(b.id));
  return `instances per class, most first: ${counted.map((g) => `${g.id} ${occurrencesOf(g)}`).join(", ")}`;
}

function classRepeatTripped({ signal, group, beside, filing }: { signal: string; group: import("../failures/class-repeat.ts").ClassGroup; beside: string; filing?: import("../failures/class-repeat.ts").Filing; }): Reading {
  const entry = (group.entry as import("../failures/class-repeat.ts").FailureClass);
  const guard = entry.guard ?? `NONE IN FORCE (${entry.guardNote ?? "the index says nothing more"}), so the first thing to fix is that there is no guard`;
  const { at, key } = newestOccurrence(group);
  return { signal, status: "tripped", firstTrippedAt: at, discriminator: `${signal}/${group.id}@${key}`,
    detail: `THE GUARD FAILED: class \`${group.id}\` (${entry.name}) has ${occurrencesText(group)}, and a second occurrence under one class is a repeat. `
      + `Its guard: ${guard}. ${filingText(filing)}${beside}` };
}

/**
 * What the class row said about this offer: it was refused (and why, so `ceo` knows nothing was filed), or it exists for an EARLIER occurrence. Empty when nothing was tried.
 * @param filing the class row's filing for this offer, if one was tried
 */
function filingText(filing: import("../failures/class-repeat.ts").Filing | undefined): string {
  if (filing === undefined) return "";
  return "refused" in filing
    ? `THE CLASS ROW WAS NOT FILED: \`row-file\` refused (${filing.refused}), so nobody has it. `
    : `A class row, ${filing.filed}, was filed for an earlier occurrence and does not cover this one. `;
}

/**
 * @param group the class's group
 * @returns what the group holds: its closed rows, and its failure-ledger refs when it has any
 */
function occurrencesText(group: import("../failures/class-repeat.ts").ClassGroup): string {
  if (group.events.length === 0) return `${group.rows.length} closed rows, ${rowsText(group.rows)}, newest first`;
  const rows = group.rows.length === 0 ? "" : `${group.rows.length} closed rows ${rowsText(group.rows)}, newest first; `;
  return `${occurrencesOf(group)} occurrences (${rows}${group.events.length} failure-ledger refs: ${group.events.join(", ")})`;
}
