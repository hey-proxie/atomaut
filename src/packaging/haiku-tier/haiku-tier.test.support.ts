import { present } from "../../lib/present.ts";
import { substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { watchedRows } from "../../plugins/fakes/watched-rows.test.support.ts";
import { HAIKU_TIER_LABEL } from "../../worker-profile.ts";
import type { Fixture } from "./haiku-tier.types.ts";

export const HOUR = 3_600_000;

export const T0 = Date.UTC(2026, 9, 10);

/**
 * The fake code host in place, holding `all` as CLOSED rows (`closedAt`, and the labels a Haiku row carries); `asked` is every request the closed-row read made of it.
 * The fake lists a window by a row's creation time, and every row here is created inside it, so only `closedAt` decides what the report keeps.
 *
 * @param all the closed rows the host holds
 */
export function closedWorld(all: Fixture[]) {
  const host = createFakeCodeHost();
  const watched = watchedRows(host);
  const createdAt = new Date(T0 + 50 * HOUR).toISOString();
  for (const row of all) {
    host.rowsWorld.rows.set(row.number, fakeRow(host.rowsWorld, row.number, { state: "CLOSED", labels: [row.haiku ? HAIKU_TIER_LABEL : "ready"], createdAt, closedAt: new Date(row.closedAt).toISOString() }));
  }
  substituteCodeHost(watched.host);
  return { world: host.rowsWorld, asked: () => watched.calls.filter((call) => call.op === "readRowsSince").map((call) => present(call.request.ask, "the window the read was asked for")) };
}
