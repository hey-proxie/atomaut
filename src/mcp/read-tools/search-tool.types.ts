/** The filters `search_tickets` narrows its found tickets by. */
export type TicketFilters = Readonly<{ state?: string; project?: string; assignee?: string }>;
