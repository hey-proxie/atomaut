/** A ticket as a created one is read for the pick scope: its team and project, each null when it has none. */
export type CreatedTicket = Readonly<{ team: string | null; project: string | null }>;
