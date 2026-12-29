import { type PullFeedback } from "../../plugins/contracts/code-host.ts";
import { type CheckHead } from "../board-view/view-types-and-filters.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { type Entry } from "../queue/queue-entries-and-outcomes.ts";

/** A pull request watched for an overrun, with what was last seen of it. */
export type WatchedPull = Readonly<{ ctx: PoolContext; entry: Entry; url: string; read: PullFeedback; hinted?: boolean }>;

/** What an answer to an overrun comes to for one pull request. */
export type OverrunAnswer = Readonly<{ lines: string[]; answer: CheckHead }> | Readonly<{ known: CheckHead | undefined }>;

/** What the board's own holds say of a pull request: it holds it now, or it does not, and last took a hold off it at `endedAt`, if it knows of one. */
export type BoardHold = Readonly<{ held: true }> | Readonly<{ held: false; endedAt: number | undefined }>;

/** Asks for the refusal a call gave: its text, or null when it gave none. */
export type AskRefusal = () => Promise<string | null>;
