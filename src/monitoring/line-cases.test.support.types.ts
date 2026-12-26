/** One line the log cases are written from: its fields, the event it is, its level and its unit. */
export type EventCase = Readonly<{ name: string; fields: Record<string, string>; event: string; level: string; unit: string }>;
