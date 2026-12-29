import type { Accepted } from "../inbound.types.ts";

/** The parts a listen run's consumer is given: the ledger, and a way to say a line into the run's events. */
export type ListenConsumerParts = { ledger: any; say: (text: string) => void; };

/** What takes what is not an answer: given its parts, it returns the function that takes each accepted event. */
export type ListenConsumer = (parts: ListenConsumerParts) => (accepted: Accepted) => Promise<unknown> | undefined;

/** What a listen run reports: the events in the order they happened, and the rows it wrote. */
export type ListenRun = { events: string[]; rows: Map<number, any>; };

/** A message that carries only its text, as `send` is handed it. */
export type TextMessage = { text: string; };
