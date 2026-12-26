import type { IncomingMessage, ServerResponse } from "node:http";

/** One route a page reports to: the sentence a key holder is refused with (`keyRefusal`), and what checks and keeps a paired page's report. */
export type ReportRoute = Readonly<{ keyRefusal: string; keep: (request: IncomingMessage, response: ServerResponse) => Promise<void> }>;

/** The files the reports are kept in. A report with no file here has no route. */
export type ReportFiles = Readonly<{ pageReports?: string; pageDraws?: string }>;

/** How a report's body is checked: the report it is, or the reason it is not one. */
export type ReportCheck<T> = (json: unknown) => T | string;
