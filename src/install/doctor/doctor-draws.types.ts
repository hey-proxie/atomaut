import type { PageName } from "../../ticket-mode/page-reports/page-reports.ts";

/** A page and the p95 of its first loads. */
export type SlowPage = Readonly<{ page: PageName; p95: number }>;

/** How many first loads and how many navigations the draw report of an hour holds. */
export type DrawCounts = Readonly<{ firstLoads: number; navigations: number }>;
