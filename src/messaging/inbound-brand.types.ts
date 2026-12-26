/** One export of a module the brand scan reads: the module's name, the export's name and its value. */
export type ExportedValue = { name: string; exportName: string; value: unknown };

/** The inbound module as a test reads it: its `createInbound`. */
export type NativeModule = { createInbound: unknown };
