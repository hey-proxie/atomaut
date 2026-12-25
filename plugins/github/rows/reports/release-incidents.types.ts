/** An incident item to file: its title and its body. */
export type IncidentItem = { title: string; body: string };

/** The incident item to close, and the comment left before the close. */
export type IncidentClosing = { number: number; comment: string };
