import assert from "node:assert/strict";
import { test } from "node:test";

import type { ViewEntry } from "../../ticket-mode/board-view/view-types-and-filters.ts";
import { crashedItems } from "./crashed-items.ts";

const AT = Date.UTC(2026, 9, 30, 12, 0);

test("HEY-666: the crashed item names the running and the queued tickets that wait on the crash", () => {
  const crashed = { ticket: { key: "A11-231" }, phase: "finished", outcome: { kind: "crashed", reason: "fetch failed" }, finishedAt: AT } as unknown as ViewEntry;
  const queued = { ticket: { key: "A11-232" }, phase: "queued", blockers: [{ key: "A11-231", state: "started", status: "In Progress" }] } as unknown as ViewEntry;
  const running = { ticket: { key: "A11-240" }, phase: "running", working: { reason: "w", at: AT, waiting: true, waits: [{ kind: "ticket", key: "A11-231", until: "merged" }] } } as unknown as ViewEntry;
  const stopped = { ...queued, ticket: { key: "A11-233" }, stoppedForBlocker: { at: AT, keys: ["A11-231"] } } as unknown as ViewEntry;
  const [item] = crashedItems([crashed, queued, stopped, running], AT);
  assert.equal(item.reason, "A11-232, A11-233 and A11-240 wait on A11-231, which crashed; a person retries it");
});
