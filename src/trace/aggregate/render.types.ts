import type { cutFigures } from "./row-figures.ts";
import type { Split } from "./index.types.ts";

/** The options of a dollar figure: whether it is a floor, a lower bound. */
export type DollarsOptions = { floor?: boolean; };

/** One merged row's cut of the rows, as `cutFigures` gives it. */
export type CutFigures = ReturnType<typeof cutFigures>;

/** The extra lines a caller adds under the report, such as the ingest's footer. */
export type RenderFooter = { ingestFooter?: string[]; };

/** The figures of one cause or class line: its repeats, its keys and its dollars. */
export type CauseFigures = { count: number; dollars: number | string; floor: boolean; unpriced?: number; keys?: number; };

/** The figures of a cause line, with the split the line's cells are read from when it has one. */
export type CauseLineFigures = CauseFigures & { split?: Split };
