/** What `checkBody` answered for one body: whether it passed, how often it ran a command, and its lines. */
export type CheckedBody = { ok: boolean; ran: number; line: string };

/** What one child under a declared host printed. */
export type HostAnswers = { elsewhere: boolean[]; refused: CheckedBody; handRun: CheckedBody };

/** The child's answers, filled by the first case that asks. */
export type SharedAnswers = { read?: HostAnswers };
