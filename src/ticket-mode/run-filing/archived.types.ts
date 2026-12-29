/** How a new ticket relates to an archived one, as its description says it. */
export type Archived = Readonly<{ label: "Related to" | "Blocked by" | "Part of"; key: string }>;

/** A relation the tracker refused because a ticket is archived, with the refusal. */
export type Refused = Archived & Readonly<{ error: Error }>;

/** The refused relations of each new ticket, by its key. */
export type RefusedByTicket = Map<string, readonly Refused[]>;

/** One write to the tracker. */
export type Write = () => Promise<unknown>;
