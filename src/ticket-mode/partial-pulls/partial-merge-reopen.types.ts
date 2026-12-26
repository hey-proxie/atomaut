// @ts-check
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { PullState } from "../ticket-source/source.ts";

/** The message a refusal carries, or null when it has none. */
export type RefusalMessage = { message: string | null };

/** What a test's finished pull request and its run say: the URL, the declaration's state, the pull's state, who settled it, and the run's fields. */
export type Finished = Readonly<{ url?: string; partial?: string; complete?: boolean; state?: PullState; by?: "integration" | "person"; fields?: Partial<Entry> }>;
