import { useEffect, useRef } from "react";
import type { PageReport } from "../../../src/ticket-mode/page-reports/page-reports.types.ts";
import type { Client } from "../api/client.ts";
import type { ViewConnection } from "../api/types.ts";
import type { Page } from "../shell/routes.ts";
import { forget, keep, keptReport } from "./kept-report.ts";
import type { UpdateView } from "./update-model.ts";
import { IDLE_WATCH, reportAfter, type Watch } from "./update-report.ts";

/** What the page needs to write down an update: the `page` it is, the `update` screen it shows, the `connection` it shows and the `client` that sends. */
export type Reporting = Readonly<{ page: Page; update: UpdateView; connection: ViewConnection | null; client: Pick<Client, "reportUpdate"> }>;

/**
 * Writes down, and sends, what this page showed of an update (HEY-22; see `update-report.ts`). The report is complete only at Back, so nothing is sent while the board is down; it is then kept in the tab's
 * `sessionStorage` (`kept-report.ts`) and sent with `keepalive`, which lets the request finish though the page reloads `BACK_AFTER_MS` after Back. The service's answer, or its refusal of the report as malformed
 * (a resend would be refused again), clears the kept copy; any other answer leaves it, and the page that loads next sends it once. The service keeps a report once whatever times it is sent. Nothing on screen
 * changes. `reporting` is what the page shows and sends with.
 */
export function useUpdateReport(reporting: Reporting): void {
  const watch = useRef<Watch>(IDLE_WATCH);
  const { client } = reporting;
  useEffect(() => resendKept(client), [client]);
  useEffect(() => {
    watch.current = look(watch.current, reporting);
  }, [reporting.update, reporting.page, reporting.connection, client]);
}

/** Look at the update screen `reporting` shows: what the page watched (`watch`) moves on, and a report that screen completes is sent. Returns what the page watches now. */
function look(watch: Watch, reporting: Reporting): Watch {
  const { page, update, connection, client } = reporting;
  if (connection === null) return watch;
  const seen = reportAfter(watch, update, { page, connection: connection.name, newId: () => globalThis.crypto.randomUUID(), at: Date.now() });
  if (seen.report !== null) deliver(client, seen.report);
  return seen.watch;
}

/** Send the report the tab kept, if it kept one: the page that was Back a few seconds ago reloaded before the service answered it. The `client` sends it. */
function resendKept(client: Pick<Client, "reportUpdate">): void {
  const kept = keptReport();
  if (kept !== null) send(client, kept);
}

/** Keep `report` in the tab, then send it with the `client`. */
function deliver(client: Pick<Client, "reportUpdate">, report: PageReport): void {
  keep(report);
  send(client, report);
}

/** Send `report` with the `client`, and forget the kept copy once the service has answered it for good. */
function send(client: Pick<Client, "reportUpdate">, report: PageReport): void {
  void client.reportUpdate(report).then((answer) => {
    if (answer.ok || answer.status === 400) forget(report.id);
  });
}
