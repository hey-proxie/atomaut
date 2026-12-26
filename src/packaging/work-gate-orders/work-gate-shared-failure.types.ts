/** A row as a test writes it: the fields that decide the hold, the rest are the world's defaults. */
export type SeededRow = { number: number; state: "OPEN" | "CLOSED"; createdAt: string; closedAt?: string; body: string; labels: string[] };
/** A CI job as a test seeds it: its first failed step and its log. */
export type Job = { failed: string; log: string };
/** A pull request as the shared-failure gate reads it: its repository and its number. */
export type PullRequestRef = { repo: string; number: number };
/** A wake order the shared-failure gate returns: its subject, prompt and session. */
export type WakeOrder = { subject: string; prompt: string; session: string };
/** The world a test seeds into the fake code host: its jobs, the files each pull request changes, and its incident rows. */
export type FakeGhSeed = { jobs?: Record<number, Job>; changed?: Record<number, string[]>; rows?: SeededRow[] };
