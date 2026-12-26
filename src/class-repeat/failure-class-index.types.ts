/** A ledger ref a person has read as NOT an occurrence of its class, and the reason */
export type NotOccurrence = { ref: string, reason: string };

/**
 * One failure class of the index: its id, name and guard, and the rules that count or exclude its ledger refs.
 * `countedSince` (agent-org#1316, a11ign/a11ign#5282) is the time from which the class's ledger refs COUNT: an earlier ref is the defect the guard fixed, not a repeat of it. Absent
 * means every ref counts, as it always did.
 *
 * `notOccurrences` (agent-org#1551) lists the ledger refs a person has read as NOT an occurrence of the class, each with the reason. Use `countedSince` when the guard fixed the
 * defect, and `notOccurrences` when the ref was never the class (a detector's false positive): the ledger is append-only, so only the index can take such a ref out of the count.
 */
export type FailureClass = { id: string, name: string, guard: string | null, guardNote: string | null, kinds?: string[], countedSince?: number, notOccurrences?: NotOccurrence[] };

/** An entry's optional `kinds` (#4633), when it declares any: the event kinds, beyond its `id`, that name the class */
export type DeclaredKinds = { kinds?: string[] };

/** An entry's optional `countedSince` (agent-org#1316), when it declares one: the epoch ms from which its refs count */
export type DeclaredCountedSince = { countedSince?: number };

/** An entry's optional `notOccurrences` (agent-org#1551), when it declares any: the refs read as not the class */
export type DeclaredNotOccurrences = { notOccurrences?: NotOccurrence[] };
