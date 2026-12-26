import { type PageName } from "./page-reports.ts";

/** The views a page report may show. */
export type PageReportView = "updating" | "slow" | "back";

/** A report of a page's state at a time. */
export type PageReport = Readonly<{
  /** A random id the page made when its Updating began, so a report sent twice is kept once. */
  id: string;
  /** The name of the connection the page was showing. */
  connection: string;
  page: PageName;
  /** The version the instance ran before the update. Null only for a page that never showed Updating. */
  from: string | null;
  to: string;
  views: readonly PageReportView[];
  updatingAt: number | null;
  slowAt: number | null;
  backAt: number;
}>;

/** One update of pages that a report carries. */
export type ReportedUpdate = Readonly<{ from: string | null; to: string; pages: readonly PageReport[] }>;

/** The file of page reports: every page of every update is a report. */
export type PageReportsFile = Readonly<{ updates: readonly ReportedUpdate[] }>;

/** A file of page updates, as a test writes it. */
export type UpdatesFile = { updates: { pages: object[] }[] };
