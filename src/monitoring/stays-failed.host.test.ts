// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- it runs only docker compose, on a throwaway project of its own
/**
 * The "stays failed" rule (HEY-296) over made-up lines, in a throwaway store started from the installed files. Run with ATOMAUT_HOST_TESTS=1 on a host with Docker: CI has no store.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { failed, finished } from "./replay-fixture.ts";
import type { Line } from "./replay-fixture.types.ts";
import { WAIT_MS, firesExactly, firing, load, skip, startStore } from "./store-fixture.ts";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

const at = (time: number, unit: string, { event, message }: Pick<Line, "event" | "message">): Line => ({ timestamp: new Date(time).toISOString(), message, host: "agents", unit, event, level: "info" });
const failure = (time: number, unit: string): Line => failed(time, { host: "agents", unit });
const refusalExit = (time: number, unit: string): Line => at(time, unit, { event: "log", message: `${unit}: Main process exited, code=exited, status=2/INVALIDARGUMENT` });

/** A unit of each shape the rule must tell apart, as of `now`. */
function lines(now: number): Line[] {
  const before = now - HOUR_MS;
  return [
    failure(before - HOUR_MS, "twice.service"), failure(before, "twice.service"),
    at(before - 1, "refused.service", { event: "started", message: "Started refused.service." }), refusalExit(before, "refused.service"), failure(before + 1, "refused.service"),
    failure(before, "once.service"),
    failure(before - HOUR_MS, "once-since-success.service"), finished(before - MINUTE_MS, { host: "agents", unit: "once-since-success.service" }), failure(before, "once-since-success.service"),
    failure(before, "retrying.service"), at(now - MINUTE_MS, "retrying.service", { event: "restart", message: "retrying.service: Scheduled restart job." }), failure(now - MINUTE_MS + 1, "retrying.service"),
    failure(before - HOUR_MS, "started-again.service"), failure(before, "started-again.service"), at(before + MINUTE_MS, "started-again.service", { event: "started", message: "Started started-again.service." }),
  ];
}

const row = (unit: string): string => `stays-failed agents ${unit} unit-failed`;

test("a unit that failed twice and one that refused are alerts, one still retrying is none, and a success ends it", { skip, timeout: 3 * WAIT_MS }, async () => {
  const store = await startStore();
  await load(store, lines(Date.now()));
  await firesExactly(store, [row("refused.service"), row("twice.service")]);
  assert.deepEqual(await firing(store), [row("refused.service"), row("twice.service")], "and no other unit");

  await load(store, [finished(Date.now(), { host: "agents", unit: "twice.service" })]);
  await firesExactly(store, [row("refused.service")]);
  assert.deepEqual(await firing(store), [row("refused.service")], "the success ended its alert");
});
