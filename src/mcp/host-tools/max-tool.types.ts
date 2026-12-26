/** What `max-tool.ts` sends the board. Types only. */

/** The body of `POST /api/max` from `set_max`: the number, and `by`, which the board's log names the change by. */
export type MaxBody = Readonly<{ max: number; by: "set_max" }>;
