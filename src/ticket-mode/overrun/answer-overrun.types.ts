import type { PoolContext } from "../pool/pool-context.types.ts";
import { type Entry } from "../queue/queue-entries-and-outcomes.ts";
import { type PullFeedback } from "../../plugins/contracts/code-host.ts";
import { type CheckHead } from "../board-view/view-types-and-filters.ts";

/** A pull request watched for an overrun, with what was last seen of it. */
export type WatchedPull = Readonly<{ ctx: PoolContext; entry: Entry; url: string; read: PullFeedback; hinted?: boolean }>;

/** What an answer to an overrun comes to for one pull request. */
export type OverrunAnswer = Readonly<{ lines: string[]; answer: CheckHead }> | Readonly<{ known: CheckHead | undefined }>;

/** Asks for the refusal a call gave: its text, or null when it gave none. */
export type AskRefusal = () => Promise<string | null>;
