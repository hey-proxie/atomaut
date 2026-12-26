/**
 * The failure-class index: where it lives, the label that names a class on a row, its entries, and the parser that reads it. A leaf: it imports nothing, so the gate and the repeat reads can both use it.
 */
import type { DeclaredCountedSince, DeclaredKinds, DeclaredNotOccurrences, FailureClass, NotOccurrence } from "./failure-class-index.types.ts";

/** Where the index lives under the project checkout. */
export const FAILURE_CLASSES_PATH = ".agent-org/failure-classes.json";

/** The label an instance carries; what follows it is the class id. */
export const CLASS_LABEL_PREFIX = "class:";

/** An entry's optional `kinds` (#4633): the event kinds, beyond its `id`, that name the class. Absent when none are declared, so an entry without them parses as it always did. */
const declaredKinds = (kinds: unknown): DeclaredKinds =>
  Array.isArray(kinds) && kinds.some((k) => typeof k === "string" && k !== "") ? { kinds: kinds.filter((k): k is string => typeof k === "string" && k !== "") } : {};

/**
 * An entry's optional `countedSince` (agent-org#1316): an ISO time, read as epoch ms. Absent when none is declared. A value that is present and is not a time is `"invalid"`, which
 * makes the whole index a stated gap: read as "count everything" it would put the storm back, and read as "count nothing" it would hide a real repeat.
 *
 * @param value the entry's `countedSince` as the index holds it, `undefined` when absent
 */
const declaredCountedSince = (value: unknown): DeclaredCountedSince | "invalid" => {
  if (value === undefined) return {};
  const at = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(at) ? { countedSince: at } : "invalid";
};

/**
 * An entry's optional `notOccurrences` (agent-org#1551): the ledger refs a person has read as NOT the class, each with the reason. Absent when none are declared. A value that is
 * present and is not a list of `{ ref, reason }` non-empty strings is `"invalid"`, which makes the whole index a stated gap: read as absent it puts the false refs back, and read as
 * empty it would hide a real repeat.
 *
 * @param value the entry's `notOccurrences` as the index holds it, `undefined` when absent
 */
const declaredNotOccurrences = (value: unknown): DeclaredNotOccurrences | "invalid" => {
  if (value === undefined) return {};
  const wellFormed = Array.isArray(value) && value.every((n) => typeof n?.ref === "string" && n.ref !== "" && typeof n?.reason === "string" && n.reason !== "");
  return wellFormed ? { notOccurrences: value as NotOccurrence[] } : "invalid";
};

/**
 * THE INDEX, parsed. `null` is text that is not an index (a bad parse, no `classes` list, an entry without a string `id`, a `countedSince` that is not a time, a `notOccurrences`
 * that is not a list of `{ ref, reason }`): a stated gap, since an index read as empty would call every class label an unknown class.
 * @param text @returns {FailureClass[] | null}
 */
export function parseFailureClasses(text: string): FailureClass[] | null {
  try {
    return classesOf(JSON.parse(text)?.classes);
  } catch {
    return null;
  }
}

function classesOf(classes: unknown): FailureClass[] | null {
  if (!Array.isArray(classes) || classes.some((c) => typeof c?.id !== "string" || c.id === "")) return null;
  const counted = classes.map((c) => declaredCountedSince(c.countedSince));
  const excluded = classes.map((c) => declaredNotOccurrences(c.notOccurrences));
  if (counted.includes("invalid") || excluded.includes("invalid")) return null;
  return classes.map((c, i) => ({ id: c.id, name: String(c.name ?? ""), guard: typeof c.guard === "string" ? c.guard : null,
    guardNote: typeof c.guardNote === "string" ? c.guardNote : null, ...declaredKinds(c.kinds), ...(counted[i] as DeclaredCountedSince),
    ...(excluded[i] as DeclaredNotOccurrences) }));
}
