import type { handoffBacklog } from "../ticket-mode/seat-prompt/handoff-queue.ts";
import type { CommandRunner } from "./index.types.ts";

/** A pane that is at a prompt its order has not been answered at: the session, the pane and the prompt it shows. */
export type PromptPane = { session: string; pane: string; prompt: string; };

/** The options of {@link panePromptOrdersNow}: the ledger, the clock, the runner and the log line writer. */
export type PromptOrdersOptions = { ledgerPath: string; now?: number; run?: CommandRunner; log?: (line: string) => void; };

/** The input of {@link promptOrdersOf}: the ledger, the clock, the runner and the log line writer. */
export type PromptOrdersInput = { ledgerPath: string; now: number; run: CommandRunner; log: (line: string) => void; };

/** The input of {@link noteRaisedPrompt}: the runner, the labels, the pane and the prompts found so far. */
export type NoteRaisedInput = { run: CommandRunner; labels: Map<any, any>; pane: any; found: PromptPane[]; };

/** The options of {@link orderStallOrdersNow}: the ledger, the orders already emitted, the backlog, the clock, the log line writer and the standing seats. */
export type StalledOrderOptions = {
  ledgerPath: string; emitted: Set<string>; backlog: ReturnType<typeof handoffBacklog>; now?: number; log?: (line: string) => void;
  standingSeats?: () => string[];
};

/** The input of the stalled-order reading: the ledger, the orders already emitted, the backlog, the clock and the standing seats. */
export type StalledOrderReadingInput = { ledgerPath: string; emitted: Set<string>; backlog: ReturnType<typeof handoffBacklog>; now: number; standingSeats: () => string[]; };

/** A pane at a prompt, with the time its prompt was first seen. */
export type PaneSince = PromptPane & { since: number; };
