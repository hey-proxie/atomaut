import type { BlockingRecord } from "../../blocking-impact.ts";
import type { LaunchFacts, OrderClock } from "../fyi-delivery-and-limits.ts";
import type { ClaimedRow, SpawnClaimer } from "../pull-request-spawn-orders.ts";
import type { CommandRunner } from "../index.types.ts";
import type { sleepSync } from "../../ticket-mode/seat-prompt/context-reset.ts";

/** A gate order to type into its seat: its cause key, the session it addresses, its text and the brief a ONE-SHOT names. */
export type GateOrder = { causeKey: string; session: string; prompt: string; briefRole?: string; };

/** The text a seat carries over the order's own prompt, such as a reviewer's verified-checkout sentence. */
export type CarriedOrderText = { prompt: string; };

/** The herdr seat an order is typed into: its label, what this tick started for it, and the text it carries. */
export type PromptTarget = { label: string; profile?: object; claimed?: ClaimedRow; workspace?: string; order?: CarriedOrderText; };

/** The collaborators a prompt is typed with: the runner and pause, the launch facts and context, and the claim, environment, id, blocking and session around it. */
export type PromptSeams = {
  run: CommandRunner; sleep?: typeof sleepSync; launch?: LaunchFacts; context: string; session?: string;
  claimer?: SpawnClaimer; env?: Record<string, string>; orderId?: string; blocking?: BlockingReader;
};

/** The collaborators one prompt is typed with, once the start has been checked. */
export type TypePromptSeams = {
  run: CommandRunner; launch?: LaunchFacts; context: string; orderId?: string; blocking: BlockingReader; session: string;
};

/** Reads the gate's last count of shelved rows that the prompt's claim-blocks line reads. */
export type BlockingReader = () => BlockingRecord | null;

/** The model a started process was given, read from its profile. */
export type ModelProfile = { model?: string; };

/** A seat's order whose window is judged: its cause key, and whether it is a resume (#2470). */
export type ContextOrder = { causeKey: string; resume?: boolean; };

/** The collaborators the context commands are typed with, and the seat and session they are sent to. */
export type ContextSeams = {
  run: CommandRunner; sleep?: typeof sleepSync; contextRoot?: string; clock?: OrderClock; session?: string;
  target: Pick<PromptTarget, "label" | "profile">;
};

/** What happens to the window before an order: `action` and an optional `note`, or the `undelivered` refusal that stops the order. */
export type ContextOutcome = { action: string; note: string | null; } | { undelivered: string; };
