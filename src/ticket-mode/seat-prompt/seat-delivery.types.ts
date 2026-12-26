import type { dropHandoffs } from "./handoff-queue.ts";
import type { handoffBatches } from "./handoff-batch.ts";
import type { OrderClock } from "./order-clock.types.ts";
import type { SeatRefusalCheck } from "./seat-allowance.types.ts";

/** One seat of herdr's roster: its label and its herdr status. */
export type RosterAgent = { label: string; status: string; };

/** What was done to the seat's window before a prompt: a {@link CONTEXT_ACTION} value, and a note for the delivered line. */
export type PreparedWindow = { context: string; note: string | null; };

/** The seat delivered to, and what the delivery asks and writes. Each omitted read is the production one. */
export type SeatDelivery = {
  label: string;
  queuePath: string;
  run?: (arguments_: string[]) => string;
  /** The herdr session the seat is cleared and prompted in, `org` by default (HEY-103). */
  session?: string;
  /** Why the seat is out of allowance, or `null`. Absent, it is not asked. */
  unavailable?: SeatRefusalCheck;
  /** When the seat was last sent an order, which decides whether its context is kept. */
  clock?: OrderClock;
  sleep?: (ms: number) => void;
  contextRoot?: string;
  /** The moment the orders' waits are measured from. */
  now?: number;
  budget?: number;
  roster?: readonly string[];
  drop?: typeof dropHandoffs;
};

/** One wake's worth of orders, as `handoffBatches` builds it, and whether the seat is resumed. */
export type WakeBatch = ReturnType<typeof handoffBatches>[number] & { resume?: boolean; };

/** A batch that was refused, and the line that says why. */
export type Refused = { refusal: string; };

/** What one batch came to: the log line and the orders of one that landed, or the line that says why it was not typed. */
export type BatchOutcome = { line: string; ids: string[]; } | Refused;

/** What a prompt is typed through: the seat, the herdr it is asked through and that herdr's session. */
export type SeatTerminal = { label: string; run: (arguments_: string[]) => string; session: string; };

/** What one delivery to a seat sent, refused and drop from the queue: a log line per batch, and every order id a delivery carried. */
export type SeatDeliveryReport = { sent: string[]; refused: string[]; ids: string[]; };

/** A test's delivery: the seat's delivery reads, and what herdr does to a prompt and a status for the one seat. */
export type Case = Partial<SeatDelivery> & {
  status?: string;
  /** The seat has no session: herdr lists no agent under its label. */
  absent?: boolean;
  orders?: string[];
  resume?: boolean;
  /** What herdr throws instead of taking this text. */
  refuses?: (text: string) => string | null;
};
