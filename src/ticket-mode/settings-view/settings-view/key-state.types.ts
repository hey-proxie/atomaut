import type { SchemaEntry } from "../../config-schema/config-schema.types.ts";
import type { ViewInput } from "../settings-view.types.ts";

/** What whether a key's parent is absent is read from. */
export type ParentAbsentRequest = Readonly<{ entry: SchemaEntry; input: ViewInput; root: Readonly<Record<string, unknown>>; path: string[] }>;

/** What a key's state is read from. */
export type StateRequest = Readonly<{ entry: SchemaEntry; value: unknown; set: boolean; aliased: boolean; parentAbsent: boolean }>;

/** What a key's source is read from. */
export type SourceRequest = Readonly<{ entry: SchemaEntry; set: boolean; aliased: boolean }>;

/** What whether a key is read is read from. */
export type ReadOfRequest = Readonly<{ entry: SchemaEntry; input: ViewInput; set: boolean }>;

/** What whether a key is in use is read from. */
export type InUseRequest = Readonly<{ entry: SchemaEntry; input: ViewInput; key: string; root: Readonly<Record<string, unknown>>; read: boolean }>;
