/** The count file as read, when its text could be read. */
export type CountFileText = { text: string };

/** The count file as read, when it is absent or cannot be read: its refusals, or `null` for unreadable. */
export type CountFileRefusals = { refusals: number | null };

/** The count file as read: its text, or its refusals when the file did not give text. */
export type CountFile = CountFileText | CountFileRefusals;
