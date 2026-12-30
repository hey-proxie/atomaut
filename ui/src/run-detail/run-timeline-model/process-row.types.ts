import type { DotTone } from "../run-timeline-model.types.ts";

/** The words and dot tone of a ticket process step on the Timeline. */
export type ProcessStepWords = Readonly<{ words: string; tone: DotTone }>;
