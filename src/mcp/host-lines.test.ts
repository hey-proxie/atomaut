// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a host read held in memory
/** HEY-141: `board_status`'s memory line, after the load line */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { HostRead } from "../ticket-mode/host-route.ts";
import { hostLines } from "./host-lines.ts";

const GB = 1024 ** 3;

const host = (over: Partial<HostRead> = {}): HostRead => ({ load: [1, 1, 1], cores: 16, services: [], update: { kind: "absent" }, ...over });

const memory = (usedGb: number) => ({ totalBytes: 30 * GB, availableBytes: (30 - usedGb) * GB, swapTotalBytes: 8 * GB, swapFreeBytes: 7.9 * GB });

const HELD = "held for memory: the host's memory is 90% used";
const lineOf = (read: HostRead, holding?: string): string | undefined => hostLines(read, null, { now: 0, holding })[1];

test("HEY-141: the memory line follows the load line, with swap and the largest run", () => {
  const read = host({ memory: memory(18.6), runs: [{ run: "HEY-114", bytes: 6.2 * GB }, { run: "HEY-2", bytes: GB }] });
  assert.equal(lineOf(read), "Memory: 62% used (18.6 of 30.0 GB), swap 0.1 of 8.0 GB; largest run HEY-114 (6.2 GB)");
  assert.equal(lineOf(host({ memory: memory(18.6), runs: [] })), "Memory: 62% used (18.6 of 30.0 GB), swap 0.1 of 8.0 GB");
});

test("HEY-141: while the hold stands the line ends by saying the board starts nothing, at whichever side of 85%", () => {
  assert.equal(lineOf(host({ memory: memory(27) }), HELD), "Memory: 90% used (27.0 of 30.0 GB), swap 0.1 of 8.0 GB, at or past 85%: the board starts nothing");
  assert.equal(lineOf(host({ memory: memory(24.6) }), HELD), "Memory: 82% used (24.6 of 30.0 GB), swap 0.1 of 8.0 GB, not yet under 80%: the board starts nothing");
  assert.doesNotMatch(lineOf(host({ memory: memory(27) }), "3 queued, and the queue is paused") ?? "", /starts nothing/);
});

test("HEY-141: a reading that cannot be made says why, and a board that serves no memory has no line", () => {
  assert.equal(lineOf(host({ memory: { unavailable: "no meminfo" } })), "Memory: unknown (no meminfo)");
  assert.equal(hostLines(host(), null, { now: 0 }).some((line) => line.startsWith("Memory")), false);
});
