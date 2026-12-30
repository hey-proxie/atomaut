import type { LedgerHandle } from "../ledger/ledger.types.ts";
import type { Readers } from "../placeholders.types.ts";
import type { Walk } from "../sources/requests/steps.types.ts";

/** `position` is the step awaiting Done (1-based; one past the last once every step is confirmed). `shown` is by message ref. */
export type Progress = { position: number; shown: Map<string, { step: number; text: string; request: string }>; shownSteps: Set<number> };

/** A step message, by its request key and its text. */
export type StepMessage = { key: string; text: string; };

/** Records the ref of a message the listener sent, so that a press under it is known. */
export type RecordSent = (messageRef: string) => void;

/** `verified` is whether a read decided it (false for a step with no `Verify:`); `checked` is what the read said. */
export type Verdict = { advance: boolean; words: string; checked: string | null; verified: boolean };

/** What the listener sends. `recordSent` is called with the sent message's ref, and writes the `shown` line that makes a press under it known. */
export type WalkReply = { reason: string; text: string; buttons?: readonly string[]; recordSent?: RecordSent; clearKeyboard?: string };

/** The ledger, the readers and the clock a walk is given. */
export type WalkDependencies = {
  ledger: Pick<LedgerHandle, "append" | "read">;
  readers: Readers; now: () => number;
};

/** The readers and the clock that read a step's placeholder. */
export type ReadDependencies = { readers: Readers; now: () => number; };

/** A Done press on a step message: the request, the message ref, the walk and how to finish it. */
export type Press = { request: string; ref: string; walk: Walk; finish: () => Promise<string | null>; };

/** The fields of a step line in the ledger. */
export type StepFields = { step: number; messageRef: string; checked: string | null; verified: boolean; };

/** A verdict together with the step it judges. */
export type VerdictStep = { step: number; verdict: Verdict; };

/** What a step that was not seen is answered with. */
export type NotSeenInput = { request: string; walk: Walk; verdict: Verdict; fields: StepFields; };

/** What the next step's message is written from. */
export type AdvancedInput = { ledger: WalkDependencies["ledger"]; request: string; total: number; step: number; text: string; words: string; };

/** A step message the walk shows, as the ledger records it. */
export type ShownStep = { request: string; step: number; text: string; };

/** The fields of a ledger line the walk writes. */
export type LedgerFields = { event: string } & Record<string, unknown>;

/** What a Done on a step that is already confirmed is answered with. */
export type StaleStepInput = {
  request: string; ref: string; walk: Walk; progress: Progress; total: number;
  shownWhenSent: (shown: ShownStep) => RecordSent;
};

/** What the last step's Done is finished with. */
export type FinishInput = { request: string; ref: string; walk: Walk; verdict: Verdict; finish: () => Promise<string | null>; confirm: () => void; };

/** The options a test harness for a walk is built with. */
export type HarnessOptions = Partial<{ body: string; readers: Readers | "none" }>;

/** A message the test provider recorded as sent. */
export type SentMessage = { messageRef: string; text: string; actions: ChatAction[] | undefined; };

/** A message the test provider is asked to send. */
export type OutgoingMessage = { text: string; actions?: ChatAction[]; };

/** A button of a message, as the fake provider is handed it. */
export type ChatAction = { label: string; data: string };
