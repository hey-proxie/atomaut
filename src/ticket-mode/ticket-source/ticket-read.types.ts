/**
 * A ticket as a run was briefed with it: `updatedAt` is null when the tracker does not say, and `readAt` is when the board read it (epoch milliseconds).
 * `updatedAt` is recorded and shown, so a reviewer can find the version the work was done against.
 */
export type TicketRead = Readonly<{ updatedAt: string | null; hash: string; description: string; readAt: number }>;
