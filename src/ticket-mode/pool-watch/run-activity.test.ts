// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the transcripts are files in a temporary folder; herdr is an injected fake and nothing is spawned
/** HEY-427: when a run last did something is read from its transcript and its subagents', and reaches `GET /api/run-changes` through the pool. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { poolFixture } from "../pool/pool-fixture.ts";
import { herdrName } from "../pool/pool.ts";
import { runChangesRoute } from "../board-routes/run-changes-route.ts";
import type { RunChangesRead } from "../board-routes/run-changes-route.types.ts";

const KEY = "NBF-1";
const MINUTE = 60_000;
const NOW = Date.UTC(2026, 11, 26, 1);

/** A run started at {@link NOW} minus an hour and listed as working, and what the route says it last did at `NOW`, with transcripts of the `ages` given, in minutes, by file. */
async function lastDone(ages: Readonly<Record<string, number>>) {
  const clock = { at: NOW - 60 * MINUTE };
  const made = poolFixture({ keys: [KEY], now: () => clock.at });
  await made.pool.tick();
  made.status.set(herdrName(KEY), "working");
  await made.pool.tick();
  clock.at = NOW;
  const session = join(made.root, "transcripts", "project", `session-${herdrName(KEY)}`);
  for (const [file, minutes] of Object.entries(ages)) writeAged(`${session}${file}`, new Date(NOW - minutes * MINUTE));
  const [, read] = runChangesRoute({ now: () => NOW, queue: () => made.store.get(), transcriptAt: made.pool.transcriptAt }, { method: "GET", path: "/api/run-changes", query: new URLSearchParams({ since: "0" }) })!;
  return (read as RunChangesRead).latest[KEY];
}

/** A transcript at `path` last written at `at`. */
function writeAged(path: string, at: Date): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "{}\n");
  utimesSync(path, at, at);
}

test("HEY-427: a working run whose transcript last grew 17 minutes ago last did something 17 minutes ago", async () => {
  assert.deepEqual(await lastDone({ ".jsonl": 17 }), { at: NOW - 17 * MINUTE, what: "transcript entry" });
});

test("HEY-427: a subagent's transcript that is the newest is the last thing the run did", async () => {
  assert.deepEqual(await lastDone({ ".jsonl": 17, "/subagents/agent-a.jsonl": 3 }), { at: NOW - 3 * MINUTE, what: "transcript entry" });
});

test("HEY-427: with no transcript to read, a working run is stamped now", async () => {
  assert.deepEqual(await lastDone({}), { at: NOW, what: "pane active" });
});
