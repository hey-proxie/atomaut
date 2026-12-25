import type { Page } from "./routes.types.ts";

/** Receives the time, in ms, at which the draw of the page was over. */
export type DrawnCallback = (ms: number) => void;

/** Stops looking for the end of a draw, and so cancels the frame that is waiting. */
export type StopLooking = () => void;

/** The page drawn, and the time its draw took, in ms. */
export type DrawnPage = Readonly<{ page: Page; ms: number }>;
