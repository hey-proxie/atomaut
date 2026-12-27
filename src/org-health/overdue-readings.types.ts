/** One order that has not reached a seat: `deferred` is a derived order the waker refused because its seat is mid-turn, named by its causeKey and dated by the tick that FIRST deferred it; `queue` is a standing seat's inbox, named by the seat and dated by its OLDEST authored order. `since` is epoch ms. */
export type StalledOrder = { kind: "deferred" | "queue", name: string, since: number };

/** The input of the order-stall reading: the time, and the stalled orders and queues (`null` when the waker's record was refused). */
export type OrderStallInput = { now: number; stalled: StalledOrder[] | null; };

/** One pane whose visible screen is an interactive prompt: the session it belongs to, herdr's pane id, WHICH prompt it is, and the tick that FIRST saw it (`since`, epoch ms -- herdr stamps no time on a screen, so the waker keeps the first sighting). */
export type PromptPane = { session: string, pane: string, prompt: string, since: number };

/** The input of the pane-prompt reading: the time, and the panes at a prompt (`null` when herdr's panes could not be read). */
export type PanePromptInput = { now: number; panes: PromptPane[] | null; };
