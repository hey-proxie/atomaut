import { pageReportOf, type PageReport } from "../../../src/ticket-mode/page-reports.ts";
import { tabStorage } from "../api/session-cache.ts";

/** Where the tab keeps a report until the service has answered it: a report sent as the page reloads may never be answered to this page, so the next page sends it again. */
export const KEPT_REPORT = "atomaut.update-report";

/** Keep `report` as the tab's one kept report. A tab that refuses its storage keeps nothing, and the report is then sent once and not again. */
export function keep(report: PageReport): void {
  try {
    tabStorage()?.setItem(KEPT_REPORT, JSON.stringify(report));
  } catch {
    forgetAny();
  }
}

/** Forget the kept report when it is the one named `id`: a newer one that took its place stays. */
export function forget(id: string): void {
  if (keptReport()?.id === id) forgetAny();
}

/** The report the tab kept, or null when it kept none or what it kept is not a report (which is forgotten). */
export function keptReport(): PageReport | null {
  const report = pageReportOf(storedJson());
  if (typeof report !== "string") return report;
  forgetAny();
  return null;
}

/** The JSON the tab kept, or null when it kept none or what it kept is not JSON. */
function storedJson(): unknown {
  try {
    return JSON.parse(tabStorage()?.getItem(KEPT_REPORT) ?? "null");
  } catch {
    return null;
  }
}

/** Forget whatever the tab kept. */
function forgetAny(): void {
  try {
    tabStorage()?.removeItem(KEPT_REPORT);
  } catch {
    return;
  }
}
