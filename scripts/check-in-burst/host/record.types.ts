/**
 * The types of `record-program.ts`.
 */
import type { Inspection } from "./inspector.types.ts";

/** What the recorder was started with: where it writes, the board's service or its launcher's process, and the inspector's port. */
export type RecorderOptions = Readonly<{ out: string; unit: string; pid?: string; port: number; isInspected: boolean }>;

/** The recorder as it runs: its options, its folder, and the open inspector, when one is. */
export type Recording = { readonly options: RecorderOptions; readonly folder: string; inspection: Inspection | null; sampling: Sampling | null; readonly startedAt: number };

/** The repeated reading of what the board says of itself, and how to end it. */
export type Sampling = Readonly<{ stop: () => Promise<void> }>;

/** What the recorder does for one word it is asked, with the word after it. */
export type Command = (recording: Recording, name: string) => Promise<object>;
