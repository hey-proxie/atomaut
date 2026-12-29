/** The three reads of the read door. */
export type DoorKind = "errors" | "lines" | "figures";

/** What the door answered: its status and its JSON body. */
export type DoorAnswer = Readonly<{ status: number; body: Readonly<Record<string, unknown>> }>;
