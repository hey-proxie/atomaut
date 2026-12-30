import assert from "node:assert/strict";
import { test } from "node:test";

import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import { createFakeTracker, fakeTicket } from "../../../plugins/fakes/tracker.ts";
import type { ErrorBody } from "../tracker-write-route.types.ts";
import { fileWith } from "./ticket-creation.ts";

const NOW = new Date(2026, 11, 4, 12).getTime();

test("A11-554: fileWith is the write file_ticket makes: the label, the Decisions entry under the filer it is given, the filed report, and a limit refusal reported", async () => {
  const tracker = createFakeTracker([fakeTicket("A11-475", { team: "A11", title: "Epic" })]);
  tracker.setFiling({ teams: ["A11"], labels: { A11: ["Ticket mode"] } });
  const noted: string[] = [];
  const dependencies = { source: tracker as TicketSource, now: () => NOW, noteFiled: () => { noted.push("filed"); return null; }, noteRefused: (message: string) => { noted.push(message); return null; } };
  const [status, answer] = await fileWith(dependencies, { title: "stalled: A11-9", description: "Why.", priority: "none", parent: null, who: "the board", decision: "filed by the board from detector stalled" });
  assert.equal(status, 200);
  assert.deepEqual(answer, { key: "FAKE-1", url: "https://tracker.example.invalid/FAKE-1", team: "A11", label: "Ticket mode", title: "stalled: A11-9", heading: "## Decisions (the board, 2026-12-04)" });
  assert.equal(tracker.ticketOf("FAKE-1")?.description, "Why.\n\n## Decisions (the board, 2026-12-04)\n\n* **Decision:** filed by the board from detector stalled\n");
  assert.deepEqual(noted, ["filed"]);
  const refusing = { ...dependencies, source: { ...tracker, createTicket: async () => { throw new Error("usage limit exceeded"); } } as TicketSource };
  const [refused, refusal] = await fileWith(refusing, { title: "t", description: "d", priority: "none", parent: null, who: "the board", decision: "x" });
  assert.equal(refused, 502);
  assert.equal((refusal as ErrorBody).error, "the tracker did not file the ticket: usage limit exceeded");
  assert.deepEqual(noted, ["filed", "usage limit exceeded"]);
});
