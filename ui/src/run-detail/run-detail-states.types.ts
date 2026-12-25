/** What a board of the Run detail page says: its status, timing and title, its buttons, its icon, and whether it shows steps. */
export type BoardWords = Readonly<{ status: string; timing: string; title: string; buttons: string[]; icon: string | null; steps: boolean }>;

/** The ticket of a run, as far as its title says what it is called. */
export type TicketTitleHolder = { ticket: { title: string } };
