import type { Intent, MessagingProvider } from "../providers/provider-contract.types.ts";

/** What a listener's intent handler is built from: the provider, the ledger, a line sink and the session stop. */
export type IntentPorts = {
  provider: Pick<MessagingProvider, "interrupt">;
  ledger: { append: (entry: Record<string, unknown>) => unknown };
  log: (line: string) => void;
  /** Stops the turn of the session a chat message goes to (HEY-69). `outcome` is `interrupt:session`'s. */
  interruptSeat?: () => SeatStopOutcome;
};

/** What the session stop answered: its outcome, and the error it gave when it failed. */
export type SeatStopOutcome = { outcome: string; error?: string };

/** Whether the provider's speech was stopped, and the error when it was not. */
export type SpeechStopOutcome = { interrupted: boolean; error?: string };

/** What carrying out an intent wrote down: whether speech was interrupted, the seat outcome and any errors. */
export type Carried = { interrupted: boolean; seat?: string; error?: string };

/** Takes one intent from a provider's inbound loop and carries it out. */
export type IntentHandler = (intent: Intent) => Promise<void>;

/** Stops the provider's speech; it may never settle, and a rejection is written down as not interrupted. */
export type SpeechInterrupt = () => Promise<void>;

/** The seat port: stops the seat and says what it did. */
export type SeatStop = () => SeatStopOutcome;
