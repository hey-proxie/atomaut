import type { Readers } from "../placeholders.types.ts";

/** The settings a reply harness is built with: the most characters a reply may hold. */
export type HarnessSettings = { maxText?: number; };

/** The options a reply harness is built with: the readers that replace the fixture's own, and the settings. */
export type HarnessOptions = HarnessSettings & { overrides?: Partial<Readers>; };

/** A reader as the counting wraps it: the arguments each takes differ. */
export type CountedRead = (...given: never[]) => unknown;

/** Wraps a reader so that its calls are counted, given the reader's name and the reader itself. */
export type CountedReader = (name: string, read: CountedRead) => (...arguments_: any[]) => Promise<any>;
