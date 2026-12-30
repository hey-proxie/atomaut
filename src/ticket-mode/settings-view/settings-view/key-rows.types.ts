import type { SchemaEntry } from "../../config-schema/config-schema.types.ts";
import type { State,ViewInput } from "../settings-view.types.ts";

/** What the rows of a key are built from: the schema entry, the view's input and the parsed root. */
export type RowsOfKeyRequest = Readonly<{ entry: SchemaEntry; input: ViewInput; root: Readonly<Record<string, unknown>>; key: string }>;

/** What one row of a key is built from. */
export type RowOfKeyRequest = Readonly<{ entry: SchemaEntry; input: ViewInput; root: Readonly<Record<string, unknown>>; key: string; path: string[]; value: unknown; set: boolean; aliased: boolean; state: State; read: boolean }>;

/** What a key's shown value is read from. */
export type ShownOfRequest = Readonly<{ entry: SchemaEntry; input: ViewInput; key: string; root: Readonly<Record<string, unknown>>; path: string[]; value: unknown; set: boolean; aliased: boolean; state: State }>;

/** The parent entry of a list's items, with the list's key and items and the state of its parent. */
export type ElementRowsParent = Readonly<{ parent: SchemaEntry; key: string; items: readonly unknown[]; state: State }>;

/** What one item row of a list is built from. */
export type ElementRowRequest = Readonly<{ entry: SchemaEntry; key: string; items: readonly unknown[]; state: State; prefix: string }>;
