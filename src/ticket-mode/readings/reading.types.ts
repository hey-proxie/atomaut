// @ts-check
import type { Reading } from "./reading.ts";

/** One target missed in a reading's period. `id` names the target for good, so the same target in two periods is found by it; `label`, `value` and `target` are the words the chairman reads. */
export type Miss = Readonly<{ id: string; label: string; value: string; target: string }>;

/** A reading that was read, or why it was not: one sentence, naming the field, which the board logs beside the reading's source. */
export type ReadingParse = Readonly<{ ok: true; reading: Reading }> | Readonly<{ ok: false; reason: string }>;

/** A JSON object of unknown fields, as a reading's file holds it before the fields are checked. */
export type Fields = Readonly<Record<string, unknown>>;

/** The options of a test reading: the misses it lists, and the fields that change from the example. */
export type ReadingOfOptions = Readonly<{ misses?: readonly Miss[]; over?: Partial<Reading> }>;

/** The fields of a reading that has been checked against the contract, as it was sent. */
export type CheckedFields = Omit<Reading, "schema">;
