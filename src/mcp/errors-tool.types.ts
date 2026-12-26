/** The query the errors route is asked: the lines since `sinceMs`, and of one host or unit when named. */
export type ErrorsQuery = Readonly<{ sinceMs: number; host?: string; unit?: string }>;
