/** The shapes of an order as the queue ports take and type it. */

import type * as queueOrderModule from "../../../prompt-session/queue-order.ts";
import type { QueuePort } from "../../converse.types.ts";

/** The order `promptOrQueue` delivers. */
export type PromptOrder = Parameters<QueuePort["promptOrQueue"]>[0];

/** The order `queueOrLose` takes. */
export type QueueOrder = Parameters<typeof queueOrderModule.queueOrLose>[0];

/** A line typed into a seat: the seat's label and the text. */
export type Delivery = { label: string; text: string; };

/** The fields of one order written to a queue file. */
export type OrderWrite = { path: string; label: string; text: string; sender: string | null; };
