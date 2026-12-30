import type { LineAt } from "./region-section.types.ts";

/** A line of a body, with the patterns of the field it is read for. */
export type LabeledLineAt = LineAt & { heading: RegExp; inline: RegExp; };

/** The heading and inline patterns of one labelled field. */
export type LabelPatterns = { heading: RegExp; inline: RegExp; };
