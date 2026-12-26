/** Why a refusal came: the primary pool is spent, or a secondary (per-minute or abuse) limit was hit. */
export type RefusalKind = "primary" | "secondary";

/** One write the queue holds, read back from its files: the call, its follow-ups, when it was queued and when it may next be made, and where it was asked. */
export type QueuedCall = {
  id: string; dir: string; argv: string[]; followUps: string[][]; queuedAtS: number; resetAtS: number; attempts: number;
  kind: RefusalKind; resource: string; cwd: string; workspace: string; session: string;
};

/** What a call's run gave back: its exit status (`null` when it was cut short), and what it wrote to stderr and stdout. */
export type RunResult = { status: number | null; stderr: string; stdout?: string };

/** Makes a queued call with the given arguments, as the account and from the directory it was queued under. */
export type RunQueued = (call: QueuedCall, argv: string[]) => RunResult;

/** The refused pool's `x-ratelimit-remaining` for a call's account, or null when there is no answer. {@link poolLeftOfQueued} reads it through the run that makes the call, so the probe goes as the same account. */
export type PoolLeftOf = (call: QueuedCall, stderr: string) => number | null;

/** How a queued call ended in one retry: `completed`, `requeued` for a refusal again, or `failed` and kept for a person to read. */
export type RetryEvent = "completed" | "requeued" | "failed";

/** One queued call's outcome in one retry: its id, its command, how it ended, and the detail a person reads. */
export type RetryOutcome = { id: string; command: string; event: RetryEvent; detail: string };

/** The inputs of `retryDue`: the clock, the runner, the refused-pool reader, and the most calls made in one tick. */
export type RetryDependencies = { nowMs: number; run: RunQueued; poolLeftOf?: PoolLeftOf; limit?: number; };

/** The inputs of `attemptCall`: the clock, the runner and the refused-pool reader. */
export type AttemptDependencies = { nowMs: number; run: RunQueued; poolLeftOf: PoolLeftOf; };

/** The inputs of `requeuedOutcome`: the clock, what the refused call's stderr said, and the refused-pool reader. */
export type RequeueInput = { nowMs: number; stderr: string; poolLeftOf: PoolLeftOf };

/** The inputs of `attachFollowUps`: the queue directory and the id of the queued call the follow-ups attach to. */
export type FollowUpTarget = { dir: string; id: string; };

/** The fields a test's hand-made queued call may replace: the id is required, the rest default. */
export type QueuedCallOverrides = Partial<QueuedCall> & { id: string };

/** A test's stand-in for a command: the answer it gives for the arguments it is asked with. */
export type CommandAnswer = (argv: string[]) => { status: number | null; stderr: string };

/** The body a test runs with its environment set. */
export type EnvironmentBody = () => void;
