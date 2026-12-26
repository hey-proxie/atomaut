/** Work a lane runs once the work before it is done: it may be asynchronous, and its result is not used. */
export type LaneWork = () => unknown;
