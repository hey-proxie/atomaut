import type { ItemRef } from "../ticket-port/port.ts";
import type { PortEventKind, TicketItem } from "../ticket-port/port.types.ts";
import type { LoggedDecision } from "../decisions/decision-provider.ts";

/** Whether a prefix of the body fits in the dynamic part's cap */
export type PrefixFits = (prefix: string) => boolean;

/** The question a run is asked: its text, the answer it gets if it cannot decide, and the answers it may give. */
export type BriefQuestion = Readonly<{ text: string; default: string; allowed: readonly string[] }>;
/** The event that woke the run. */
export type BriefEvent = Readonly<{ kind: PortEventKind; at: string; actor: string | null }>;

export type BriefInput = Readonly<{
  sharedInstructions: string;
  roleExcerpt: string;
  item: ItemRef;
  event: BriefEvent;
  question: BriefQuestion;
  /** The decision log's entries as `decisionsIn` returns them, oldest first. The newest {@link RECENT_DECISIONS} are kept. */
  recentDecisions: readonly LoggedDecision[];
  memoryExcerpt: string;
}>;

export type Brief = Readonly<{ prefix: string; dynamic: string; boundary: string }>;

/** The parts of the dynamic section that are trimmed, as they are rendered. Everything else is fixed by the item and the question. */
export type Trimmable = { memory: string; decisions: readonly LoggedDecision[]; body: string };

export type Fit = { input: BriefInput; item: TicketItem; bodyCut: boolean };
