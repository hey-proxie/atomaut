import type { OrderClock } from "../ticket-mode/seat-prompt/order-clock.types.ts";
import type { HerdrCall } from "./index.types.ts";

/** What is said to a seat: the seat's label and the order's text. */
export type SeatOrder = { label: string; text: string; };

/** The options of {@link clearThenPrompt}, each one passed on to the window preparation and the delivery. */
export type ClearThenPromptOptions = {
  sender?: string; sleep?: (ms: number) => void; contextRoot?: string; sessions?: string | URL;
  clock?: OrderClock; session?: string;
};

/** What {@link promptWithContext} did: the window action taken, and the report to print (`null` when the prompt landed). */
export type PromptOutcome = { action: string; report: string | null; };

/** Where one prompt is typed: the herdr caller, the herdr session, and the seat's label. */
export type PromptTarget = { run: HerdrCall; session: string; label: string; };

/** The order a seat is given, with who asked for it, as {@link deliveredText} takes it. */
export type DeliveredOrder = { label: string; text: string; sender: string | null; };

/** How a delivered text is framed: whether it is a follow-up, and what the window did first. */
export type DeliveredFraming = { followUp?: boolean; context?: string; };

/** Builds the text of one prompt, when it is typed. */
export type PromptText = () => string;
