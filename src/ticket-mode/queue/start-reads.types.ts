/** The fields of a queued run the start reads decide on. */
export type ReadState = Readonly<{
  phase: string;
  blockers?: readonly unknown[];
  blockersReadAt?: number;
  blockersFailure?: Readonly<{ error: string; retryAt: number }>;
  paths?: readonly string[];
  plan?: unknown;
  review?: unknown;
  decisions?: boolean;
  pathsFailure?: string;
  pathsRetryAt?: number;
}>;

/** How a hold words a failed read: with the time the board asks again, or without it, for a reason the log says once. */
export type HoldWording = Readonly<{ retry: (at: number | undefined) => string }>;

/** The options a hold is judged with: the time the age is judged at, and how a failed read is worded. */
export type HoldOptions = { now?: number; wording?: HoldWording };
