import type { FakeRowsWorld } from "../../plugins/fakes/messages/messaging-world.test.support.ts";
import type { Accepted } from "../inbound.types.ts";
import type { LedgerHandle } from "../ledger/ledger.types.ts";

/** The parts a listen run's consumer is given: the ledger, and a way to say a line into the run's events. */
export type ListenConsumerParts = { ledger: LedgerHandle; say: (text: string) => void; };

/** What takes what is not an answer: given its parts, it returns the function that takes each accepted event. */
export type ListenConsumer = (parts: ListenConsumerParts) => (accepted: Accepted) => Promise<unknown> | undefined;

/** What a listen run reports: the events in the order they happened, and the rows it wrote. */
export type ListenRun = { events: string[]; rows: FakeRowsWorld["rows"]; };

/** A message that carries only its text, as `send` is handed it. */
export type TextMessage = { text: string; };

/** What a write of the fake code host is asked, cut to what a test records. */
export type RowAsk = { number: number; label?: string };

/** A write of the fake code host, as a test calls it on. */
export type RowWrite = (request: RowAsk) => unknown;
