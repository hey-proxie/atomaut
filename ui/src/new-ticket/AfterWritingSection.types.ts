import type { QueueView } from "../api/types.ts";
import type { AfterWriting } from "./new-ticket-model.types.ts";

/** The props of the "After writing" section: the choice made, the live queue, whether it is disabled, and what takes a choice. */
export type AfterWritingSectionProps = Readonly<{ after: AfterWriting; /** The live queue, whose pause holds queued tickets; null before it is read. */ queue: QueueView | null; disabled: boolean; onChoose: (after: AfterWriting) => void }>;

/** The props of the toggle of the two choices. */
export type AfterToggleProps = Readonly<{ after: AfterWriting; disabled: boolean; onChoose: (after: AfterWriting) => void }>;
