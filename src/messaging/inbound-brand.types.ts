import type { isAccepted } from "./inbound.ts";

/** One export of a module the brand scan reads: the module's name, the export's name and its value. */
export type ExportedValue = { name: string; exportName: string; value: unknown };

/** The inbound module as a test reads it: its `createInbound` and its check of a minted value. */
export type NativeModule = { createInbound: unknown; isAccepted: typeof isAccepted };
