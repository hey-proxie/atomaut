import type { FigureSpec } from "./figures.types.ts";
import type { Watch } from "./watch.types.ts";

/** What the reopen comment is written from: the watch, its figure's spec and breach, and the highest reading as words. */
export type ReopenParts = Readonly<{ watch: Watch; spec: FigureSpec; breach: NonNullable<Watch["breach"]>; peak: string }>;
