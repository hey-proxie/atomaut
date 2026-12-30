/**
 * The types of `board-answers.ts`.
 */

import type { PageReport } from "../../src/ticket-mode/page-reports/page-reports.types.ts";

/** What the board's queue answers: the entries it holds and the update it is on. */
export type QueueAnswer = { entries: { ticket: { key: string }; phase: string; toolVersion?: string }[]; update: { version: string | null; note: unknown; next: string | null } };

/** What `ticket:page-reports --json` answers: the version running, and the last update's pages. */
export type PageReportsAnswer = { running: string | null; last: { pages: PageReport[] } | null };
