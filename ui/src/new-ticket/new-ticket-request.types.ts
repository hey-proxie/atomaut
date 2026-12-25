import type { WriterBoard } from "./new-ticket-fixtures.types.ts";
import type { Run } from "./use-writer-runs.types.ts";

/** How a test's writer answers an accepted request: the runs `answerWith` gives, from the view and the new run. */
export type AcceptedAnswer = (view: WriterBoard["view"], run: Run) => { runs: Run[] };

/** The options of a test's send: the request's text, its mode, and the Manual choices by their label. */
export type SendOptions = Readonly<{ text?: string; mode?: "quick" | "grill"; manual?: Readonly<Record<string, string>> }>;

/** The request a test's writer is sent: its text, its mode and its placement. */
export type AskedRequest = { request: string; mode: Run["mode"]; placement: Run["placement"] };
