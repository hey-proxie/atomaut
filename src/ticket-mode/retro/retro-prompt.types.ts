/** A headless run's JSON result, as far as the retro reads it: its text, and whether it is an error. */
export type HeadlessReply = { result?: unknown; is_error?: unknown };

/** A headless run's result that answered with text, not an error. */
export type HeadlessAnswer = { result: string };

/** The answer the model gives the retro: the lessons it proposes, as it wrote them. */
export type RetroAnswerBody = { lessons?: unknown };

/** One proposed lesson as the model wrote it, before it is checked. */
export type RawProposal = { id?: unknown; text?: unknown; runs?: unknown };
