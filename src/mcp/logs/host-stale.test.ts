/** HEY-660: `check_in` and `board_status` say which parts of the host the board did not read in time */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { HostRead } from "../../ticket-mode/board-routes/host-route.types.ts";
import { loadLine } from "./host-lines.ts";

const NOW = Date.parse("2027-01-01T15:50:00Z");
const HOST = { load: [1, 1, 1], cores: 16 } as unknown as HostRead;

test("HEY-660: a part that is not fresh is named with the age of its reading, and why it failed", () => {
  const stale = [{ part: "services", at: NOW - 12_000 }, { part: "claudeLimits", at: null, why: "disk gone\nmore" }] as const;
  assert.match(loadLine({ ...HOST, stale }, NOW), /\nHost parts not read in time: services as read \S+.* ago, Claude limits not read yet \(disk gone\)$/);
  assert.equal(loadLine(HOST, NOW), "Host: load 1.0 (1 min) of 16 cores");
});
