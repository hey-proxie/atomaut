import type { SchemaEntry } from "../config-schema/config-schema.types.ts";
import type { PathExists } from "./index.types.ts";

/** A setting's key and the value the file holds at it. */
export type ShownValue = Readonly<{ key: string; value: unknown }>;

/** What a secret's words are read from: the key and value, the schema entry, and the reader of secret paths. */
export type SecretWordRequest = Readonly<{ key: string; value: unknown; entry: SchemaEntry; exists: PathExists }>;
