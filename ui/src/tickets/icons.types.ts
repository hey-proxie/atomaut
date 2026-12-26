/** The props of a section's collapse chevron: whether the section is open. */
export type FoldChevronProps = Readonly<{ open: boolean }>;

/** The props of a section's status icon: the status name. */
export type StatusIconProps = Readonly<{ status: string }>;

/** The props of a ticket's priority mark: the priority number, 0 for none up to 4 for Urgent. */
export type PriorityMarkProps = Readonly<{ priority: number }>;

/** The props of the no-plan mark: its label, and whether a parent's plan covers the ticket. */
export type NoPlanMarkProps = Readonly<{ note: string; covered: boolean }>;
