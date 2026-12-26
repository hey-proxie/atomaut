/** The paths a standing engineer's tree may take, seen through the two seams the claim check reads. */
export type Seams = { exists: (path: string) => boolean; owner: (path: string) => string | null };

/** The body a scratch directory is given to write into. */
export type ScratchBody = (directory: string) => void;

/** An order the gate makes for a Ready row, as these tests read it: its cause, its session and its prompt. */
export type GateOrder = { cause: string; session: string; prompt: string };

/** An order seen only through its cause, which is all some checks need. */
export type CausedOrder = { cause: string };

/** The options of `tickNTimes`: the ticks to run, the rows each sees, the claim seams and the scratch state directory. */
export type TickNTimesOptions = { ticks: number; rows: unknown[]; host: Seams; directory: string };

/** An order for a Ready row refused too many ticks running, with the key and discriminator the gate gives it. */
export type UnclaimableOrder = { session: string; prompt: string; causeKey: string; discriminator: string };
