import type { OrderClock } from "../ticket-mode/seat-prompt/order-clock.types.ts";

/** The options of {@link clearBeforeOrder}: the sleep, the context root, the sessions file and the clock. */
export type ClearBeforeOptions = { sleep?: (ms: number) => void; contextRoot?: string; sessions?: string | URL; clock?: OrderClock; };

/** Whether the order to clear a seat's context was sent, and the refusal it ended with when it was not. */
export type ClearBeforeOutcome = { sent: boolean; refusal: string | null; };
