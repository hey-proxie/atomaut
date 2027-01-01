/** HEY-677: what the board itself uses and starts is sent as counters, and left out where it cannot be read */
import assert from "node:assert/strict";
import { test } from "node:test";

import { boardUseFigures } from "./board-use-figures.ts";

test("the service's seconds, each thread and collection kind and each program are a counter of the host", () => {
  const samples = boardUseFigures("h", 2_500_000, { threads: { main: 2, v8: 1 }, gc: { minor: 0.5 }, programs: { "git log": 3 } });
  assert.deepEqual(samples, [
    { labels: { __name__: "atomaut_board_cpu_seconds_total", host: "h" }, value: 2.5 },
    { labels: { __name__: "atomaut_board_thread_cpu_seconds_total", host: "h", thread: "main" }, value: 2 },
    { labels: { __name__: "atomaut_board_thread_cpu_seconds_total", host: "h", thread: "v8" }, value: 1 },
    { labels: { __name__: "atomaut_board_gc_seconds_total", host: "h", kind: "minor" }, value: 0.5 },
    { labels: { __name__: "atomaut_board_programs_total", host: "h", program: "git log" }, value: 3 },
  ]);
});

test("a cgroup that cannot be read is left out rather than sent as 0, and so is a board that measures nothing", () => {
  assert.deepEqual(boardUseFigures("h", undefined, null), []);
  assert.deepEqual(boardUseFigures("h", undefined, { threads: {}, gc: {}, programs: {} }), []);
  assert.deepEqual(boardUseFigures("h", 0, null).map(({ value }) => value), [0]);
});
