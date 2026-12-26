/** A piece of work run on a board, which may be synchronous or return a promise of its answer. */
export type BoardStopBody<Answer> = () => Answer | Promise<Answer>;
