/** One number now: its series' labels, `__name__` among them, and its value. */
export type Sample = Readonly<{ labels: Readonly<Record<string, string>>; value: number }>;
