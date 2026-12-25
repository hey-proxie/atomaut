import type { SchemaEntry } from "../ticket-mode/config-schema/config-schema.ts";
/** The schema this checkout reads once per process, held until it is first asked for. */
export type DefaultSchemaCache = { entries: readonly SchemaEntry[] | null };
