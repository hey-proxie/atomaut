import type { Json } from "../board-routes/local-http.types.ts";
import type { SavedChoice, WritersView } from "../read-routes.ts";
import type { Placement } from "../run-filing/writer-placement.types.ts";
import type { TicketSettings } from "../settings/index.types.ts";
import type { Board } from "./board-types.types.ts";

/** What a new-ticket request is queued with: the board, the request as it was sent, its text, mode, form and placement. */
export type QueuedWriterParts = Readonly<{ board: Board; body: Json; request: string; mode: "quick" | "grill"; form: Readonly<Record<string, string | undefined>>; placement: Placement }>;

/** What a request's model and effort are stamped from: the machine's settings and the saved choice, read now. */
export type WriterChoiceGiven = Readonly<{ settings: TicketSettings; saved: SavedChoice }>;

/** The model and effort a new-ticket request is stamped with. */
export type WriterChoice = Readonly<{ model: string; effort: string }>;

/** What an agent's new-ticket request answers: the new-ticket runs, and the id of the run it made. */
export type AgentWriterAnswer = WritersView & Readonly<{ id: string }>;
