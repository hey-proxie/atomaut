// @ts-check
import type { Watch } from "../watch-model.types.ts";

/** What a window that may have closed is judged with: its watch, its written length, the clock and why the board could not say. */
export type ClosingStep = Readonly<{ watch: Watch; windowMs: number; now: number; why: string }>;
