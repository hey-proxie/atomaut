// @ts-check
/** The types of the tests of a worker's settings. */
import type { StatusLineSetting } from "../claude-limits/reading.types.ts";

/** A worker's settings, as far as its status line. */
export type StatusLineSettings = Readonly<{ statusLine: StatusLineSetting }>;
