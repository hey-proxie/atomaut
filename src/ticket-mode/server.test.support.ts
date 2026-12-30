/**
 * The fixtures `server.test.ts` shares with the test files of the modules split out of its subject.
 */
import type { TicketSource } from "../plugins/contracts/tracker.types.ts";
import type { Ticket } from "../plugins/contracts/tracker-records.types.ts";
import { ticket } from "./server/board-fixture.ts";

export const WRITER = { writer: { run: "Run the a11ign:create-ticket skill for this request: {request}, in {dir}." }, terminal: "http://127.0.0.1:7318/?ws={workspace}&pane={pane}&view=terminal" };
/** A tracker that answers reads: it holds NBF-1, A11-12 and the tickets a run files. */
export function creating(): TicketSource {
  return {
    assigned: async () => [ticket("NBF-1")],
    read: async (key) => (key === "NBF-1" || key === "A11-12" || key.startsWith("NBF-10") ? { ...ticket(key), team: key.split("-", 1)[0] } as Ticket : null),
    download: async () => [],
  };
}
