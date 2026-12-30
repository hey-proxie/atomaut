import type { SchemaEntry } from "../../config-schema/config-schema.types.ts";

/** The edit a schema entry has when the page may change it. */
export type EditableEdit = Extract<SchemaEntry["edit"], { editable: true }>;

/** A schema entry the page may change, with its editable edit. */
export type Editable = SchemaEntry & Readonly<{ edit: EditableEdit }>;

/** The schema entry a change's key names, with the path it sets in the file. */
export type ResolvedEntry = Readonly<{ entry: Editable; path: readonly string[] }>;

/** A schema key as a pattern over a dotted key, with the length of its literal part. */
export type KeyPattern = Readonly<{ pattern: RegExp; literal: number }>;
