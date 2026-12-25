import type { NewTicketForm } from "./new-ticket-model.types.ts";

/** How a ticket is written: quick, or grilled. */
export type Mode = NewTicketForm["mode"];

/** The props of the "How to write it" choice: the mode chosen, whether Grill can be chosen, and what chooses a mode. */
export type ModeCardsProps = Readonly<{ mode: Mode; grill: boolean; onChoose: (mode: Mode) => void }>;

/** The props of one card of the choice. */
export type ModeCardProps = Readonly<{ mode: Mode; chosen: boolean; name: string; text: string; disabled?: boolean; onChoose: (mode: Mode) => void }>;
