import type { AnswersSince, KeptAnswer } from "../auto-answers/record.types.ts";
import type { LastEvent } from "../stalls/detect.types.ts";
import type { PaperworkHold } from "../paperwork/held-now.types.ts";
import type { SendBackCounts } from "../paperwork/send-backs.types.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { RunEvent } from "../queue/run-log.ts";

/** What the route reads through: the board's clock, its queue (absent on a board that serves none) and, when its pool reads them, when each run's transcripts last grew. */
export type RunChangesDependencies = Readonly<{ now: () => number; queue?: () => Queue; stateDir?: string; transcriptAt?: (entry: Entry) => number | null }>;

/** One event of a run's log, with the key of the run's ticket. */
export type RunChange = RunEvent & Readonly<{ key: string }>;

/** An automatic answer, and how a person overrules it now: the answer route, or a decision on the ticket. */
export type ListedAnswer = KeptAnswer & Readonly<{ overruleBy: "answer" | "decision" }>;

/** Where the record of automatic answers is, and the clock that times its read. */
export type RecordRead = Readonly<{ stateDir: string; now: () => number }>;

/** The automatic answers of the window, which opens at `since`. */
export type ListedAnswers = Readonly<{ since: AnswersSince["since"]; answers: readonly ListedAnswer[] }>;

/** What the route answers: the changes, oldest first, and by ticket key the newest thing each starting or running run did. */
export type RunChangesRead = Readonly<{
  changes: readonly RunChange[]; latest: Readonly<Record<string, LastEvent>>;
  /** The send-backs by kind and the heads held back since `since` (HEY-375), null when their record cannot be read, absent on a board that keeps none. */
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- run-changes-route.ts leaves it out with no state directory and gives null when the record cannot be read (countedSendBacks)
  sendBacks?: SendBackCounts | null;
  /** The pull requests held for paperwork now (HEY-393), whatever `since` is; null when their record cannot be read, absent on a board that keeps none. */
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- run-changes-route.ts leaves it out with no state directory and gives null when the record cannot be read (paperwork/held-now.ts)
  paperworkHolds?: readonly PaperworkHold[] | null;
  /** The automatic answers since the last read, or since an earlier `since` that was asked for (HEY-52); null when their record cannot be read, absent on a board that keeps none. */
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- run-changes-route.ts leaves it out with no state directory and gives null when the record cannot be read (listedAnswers)
  autoAnswers?: ListedAnswers | null;
}>;

/** The request as the route is asked it: its method, its path and its query. */
export type RunChangesRequest = Readonly<{ method: string; path: string; query: URLSearchParams }>;
