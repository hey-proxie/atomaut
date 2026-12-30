// @ts-check
import type { PageName } from "../../page-reports/page-reports.ts";

/** A page the sidebar lists. A run's own page is reached from the Runs page and has no link there. */
export type SidebarPage = Exclude<PageName, "Run detail">;
