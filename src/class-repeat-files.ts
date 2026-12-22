/**
 * Split out of `src/class-repeat.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: CLASS_LABEL_PREFIX, CLASS_REPEAT_WINDOW_MS, ClassGroup, ClassRepeatFact, ClassRow, FAILURE_CLASSES_PATH, FailureClass, Filing, LedgerRepeat, RECENT_CLOSED_WINDOW, classifyIncident, declaredCountedSince, declaredKinds, declaredNotOccurrences, guardChangedCommand, newestOccurrence, occurrenceLines, parseFailureClasses. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { createHash } from "node:crypto";
import { type DecisionDeps } from "./decision-provider.ts";
import { matchFailureClass, type ClassMatch, type Incident } from "./class-match.ts";

/** Where the index lives under the project checkout. */
export const FAILURE_CLASSES_PATH = ".agent-org/failure-classes.json";

/** The label an instance carries; what follows it is the class id. */
export const CLASS_LABEL_PREFIX = "class:";

/**
 * HOW LONG A REPEAT STAYS OFFERED, and it is what makes the offer ONE offer. A closed row stays closed, so the condition "two rows under one class"
 * never clears by itself, and an order for a condition that stands would be re-sent every two hours until `MAX_DELIVERIES`. The repeat is therefore
 * offered only while its NEWEST instance closed within this window, and the discriminator names that instance: the same newest row is the same key,
 * and a third row is a new key and a new offer. STRICTLY UNDER `wake.ts`'s `JUDGMENT_TTL_MS` (two hours), as `ANSWER_GIVEN_WINDOW_MS` is and for the
 * same reason: past the TTL the ledger would send the same key a second time. The price is that a gate that did not tick for this long misses the offer.
 */
export const CLASS_REPEAT_WINDOW_MS = 90 * 60 * 1000;

export const RECENT_CLOSED_WINDOW = 100;

/**
 * `countedSince` (agent-org#1316, a11ign/a11ign#5282) is the time from which the class's ledger refs COUNT: an earlier ref is the defect the guard fixed, not a repeat of it. Absent
 * means every ref counts, as it always did.
 *
 * `notOccurrences` (agent-org#1551) lists the ledger refs a person has read as NOT an occurrence of the class, each with the reason. Use `countedSince` when the guard fixed the
 * defect, and `notOccurrences` when the ref was never the class (a detector's false positive): the ledger is append-only, so only the index can take such a ref out of the count.
 */
export type FailureClass = { id: string, name: string, guard: string | null, guardNote: string | null, kinds?: string[], countedSince?: number, notOccurrences?: { ref: string, reason: string }[] };

/** a CLOSED row and the class ids its `class:` labels name; `closedAt` is epoch ms */
export type ClassRow = { number: number, closedAt: number | null, classes: string[] };

/** a ledger kind seen with two or more DISTINCT refs (`repeatsIn`), `refs` oldest first, and when the newest of them was recorded (epoch ms) */
export type LedgerRepeat = { classKey: string, refs: string[], newestAt: number };

/** What one class's filing came to: the row it was filed as (`filed`) and the occurrence that row covers (`covers`, see `newestOccurrence`), or the reason `row-file` refused */
export type Filing = { filed: string, covers: string } | { refused: string };

/**
 * `unreadable` is a refused read of the labels or the file and says why: it is never "no repeats". `ledger` is the failure ledger's repeats (#4450), or `{ unreadable }` for a ledger
 * that is there and cannot be read; OMITTED when the caller does not ask. `filings` is what `fileClassRepeats` did this tick, by class id; OMITTED when the caller files nothing.
 */
export type ClassRepeatFact = { index: FailureClass[], rows: ClassRow[], ledger?: LedgerRepeat[] | { unreadable: string }, filings?: Record<string, Filing> } | { unreadable: string };

/**
 * THE INDEX, parsed. `null` is text that is not an index (a bad parse, no `classes` list, an entry without a string `id`, a `countedSince` that is not a time, a `notOccurrences`
 * that is not a list of `{ ref, reason }`): a stated gap, since an index read as empty would call every class label an unknown class.
 * @param text @returns {FailureClass[] | null}
 */
export function parseFailureClasses(text: string): FailureClass[] | null {
  try {
    const classes = JSON.parse(text)?.classes;
    if (!Array.isArray(classes) || !classes.every((c) => typeof c?.id === "string" && c.id !== "")) return null;
    const counted = classes.map((c) => declaredCountedSince(c.countedSince));
    const excluded = classes.map((c) => declaredNotOccurrences(c.notOccurrences));
    if (counted.includes("invalid") || excluded.includes("invalid")) return null;
    return classes.map((c, i) => ({ id: c.id, name: String(c.name ?? ""), guard: typeof c.guard === "string" ? c.guard : null,
      guardNote: typeof c.guardNote === "string" ? c.guardNote : null, ...declaredKinds(c.kinds), ...(counted[i] as { countedSince?: number }),
      ...(excluded[i] as { notOccurrences?: { ref: string, reason: string }[] }) }));
  } catch {
    return null;
  }
}

/** An entry's optional `kinds` (#4633): the event kinds, beyond its `id`, that name the class. Absent when none are declared, so an entry without them parses as it always did. */
const declaredKinds = (kinds: unknown): { kinds?: string[] } =>
  Array.isArray(kinds) && kinds.some((k) => typeof k === "string" && k !== "") ? { kinds: kinds.filter((k): k is string => typeof k === "string" && k !== "") } : {};

/**
 * An entry's optional `countedSince` (agent-org#1316): an ISO time, read as epoch ms. Absent when none is declared. A value that is present and is not a time is `"invalid"`, which
 * makes the whole index a stated gap: read as "count everything" it would put the storm back, and read as "count nothing" it would hide a real repeat.
 */
const declaredCountedSince = (value: unknown): { countedSince?: number } | "invalid" => {
  if (value === undefined) return {};
  const at = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isFinite(at) ? { countedSince: at } : "invalid";
};

/**
 * An entry's optional `notOccurrences` (agent-org#1551): the ledger refs a person has read as NOT the class, each with the reason. Absent when none are declared. A value that is
 * present and is not a list of `{ ref, reason }` non-empty strings is `"invalid"`, which makes the whole index a stated gap: read as absent it puts the false refs back, and read as
 * empty it would hide a real repeat.
 */
const declaredNotOccurrences = (value: unknown): { notOccurrences?: { ref: string, reason: string }[] } | "invalid" => {
  if (value === undefined) return {};
  const wellFormed = Array.isArray(value) && value.every((n) => typeof n?.ref === "string" && n.ref !== "" && typeof n?.reason === "string" && n.reason !== "");
  return wellFormed ? { notOccurrences: value as { ref: string, reason: string }[] } : "invalid";
};

/**
 * `rows` newest first (by close time, then by number); `entry` is `null` for a label naming no class. `events` are the distinct refs the failure ledger holds for the class, oldest first,
 * and `eventsNewestAt` when the newest was recorded (`null` when there are none): an event is an occurrence that never became a row (#4450).
 */
export type ClassGroup = { id: string, entry: FailureClass | null, rows: ClassRow[], events: string[], eventsNewestAt: number | null };

/** An occurrence as a line of the row's body: a closed row links itself, a ledger ref is quoted. */
export const occurrenceLines = (group: ClassGroup): string[] => [
  ...group.rows.map((row) => `- #${row.number}${row.closedAt === null ? "" : ` (closed ${new Date(row.closedAt).toISOString()})`}`),
  ...group.events.map((ref) => `- failure ledger \`${group.id}\`: ${ref}`),
];

/**
 * The `node -e` that is true once the class has a guard that is not the one it had when it repeated: a guard that is `null` must be set, and one that is set (a repeat inside the window
 * means it failed) must be replaced, which is what "the guard failed" asks. The old guard is carried as its sha1, so no quoting of free text reaches the shell.
 */
export function guardChangedCommand(group: ClassGroup): string {
  const was = createHash("sha1").update(String(group.entry?.guard ?? null)).digest("hex");
  return `node -e "const c=JSON.parse(require('node:fs').readFileSync('${FAILURE_CLASSES_PATH}','utf8')).classes.find((c)=>c.id==='${group.id}'); `
    + `const h=require('node:crypto').createHash('sha1').update(String(c.guard)).digest('hex'); process.exit(c.guard!==null&&h!=='${was}'?0:1)"`;
}

/**
 * THE NEWEST OCCURRENCE OF A GROUP, as the time it happened and a key naming it: a closed row's number, or a ledger ref. The key is what an order is discriminated by and what a filed row
 * COVERS, so the same newest occurrence is the same offer and a later one is a new one. A row wins a tie. `at` is `null` for a row with no close time and no event after it.
 */
export function newestOccurrence(group: ClassGroup): { at: number | null, key: string } {
  const [row] = group.rows;
  const rowAt = row?.closedAt ?? null;
  const eventIsNewer = group.eventsNewestAt !== null && (row === undefined || group.eventsNewestAt > (rowAt ?? 0));
  return eventIsNewer ? { at: group.eventsNewestAt, key: group.events[group.events.length - 1] } : { at: rowAt, key: String(row.number) };
}

/**
 * WHICH CLASS IS A NEW INCIDENT, AS THE LABEL TO APPLY (#4633). `label` is `class:<id>` when the incident matched a known class and `null` when it is none-of-these, in which case NO label is
 * written: this only names it, and the gate applies it. The matching, its provider and its deterministic rule (exact kind) are `class-match.ts`.
 */
export async function classifyIncident(incident: Incident, index: FailureClass[], deps: DecisionDeps): Promise<ClassMatch & { label: string | null }> {
  const match = await matchFailureClass(incident, index, deps);
  return { ...match, label: match.classId === null ? null : `${CLASS_LABEL_PREFIX}${match.classId}` };
}
