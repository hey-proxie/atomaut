// @ts-check
import type { ReviewState } from "../../../plugins/contracts/code-host/review.types.ts";
import type { BoardSignal } from "../../board-signals/store.ts";

/** What one pull request came to: its signal (null when it is not stuck), or unknown when its state could not be read. */
export type Reading = Readonly<{ signal: BoardSignal | null }> | "unknown";

/** One pull request the detector looks at: its address, its review state, whether a reviewer is started for its head, and the ticket whose run holds it (null when none does). */
export type Looked = Readonly<{ url: string; state: ReviewState; started: boolean; key: string | null }>;
