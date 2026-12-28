import type { TicketText } from "../../plugins/contracts/tracker-records.types.ts";

/** A refresh's reading of the tickets' texts, told which `keys` are of unfinished runs. */
export type TextsRead = (keys: readonly string[], unfinished: ReadonlySet<string>) => Promise<ReadonlyMap<string, TicketText>>;

/** A reading of the tickets' texts for the `keys` asked, with no word of which are unfinished. */
export type TextsReading = (keys: readonly string[]) => Promise<ReadonlyMap<string, TicketText>>;

/** The tickets to read, and those of them that are watched. */
export type AskedTickets = Readonly<{ keys: readonly string[]; watched: readonly string[] }>;
