// @ts-check
import type { MergeFlow, PullFeedback, StackMergeFacts } from "../../plugins/contracts/code-host.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** What a test says the board reads of a run: its pull request's feedback, its merge flow, its base, its stack and its entry. */
export type Seen = Readonly<{ feedback?: Partial<PullFeedback>; flow?: MergeFlow | null; base?: string; stack?: Partial<StackMergeFacts>; run?: Partial<Entry> }>;
