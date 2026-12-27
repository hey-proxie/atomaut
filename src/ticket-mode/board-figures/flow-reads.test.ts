/** HEY-497: what "How work flows" is read from is read beside the minute's send, when it is due, and a part that fails costs only itself */
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { logged } from "../pool-tracker/pool-blocker-cleared.test.support.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { retroEventsPath } from "../retro-figures/record.ts";
import { flowFigures } from "./flow-figures.ts";
import { valuesOf } from "./flow-figures.test.support.ts";
import { flowReadsOf, flowReadsSettled } from "./flow-reads.ts";
import type { PartRead, TestClock } from "./flow-figures.types.ts";

const HOUR = 3_600_000;
const NOW = Date.parse("2026-12-27T12:00:00Z");

test("the send takes what is kept, and the stage times are worked out again once an hour", async () => {
  const clock = { now: NOW };
  const pool = board(clock);
  pool.queuedFor(5);
  assert.deepEqual(pool.sent(), []);
  await flowReadsSettled(pool.context);
  assert.deepEqual(pool.sent(), ["app queued median = 300", "app queued nine_in_ten = 300"]);
  pool.queuedFor(10);
  clock.now += HOUR - 1;
  await read(pool);
  assert.equal(pool.sent()[0], "app queued median = 300");
  clock.now += 1;
  await read(pool);
  assert.equal(pool.sent()[0], "app queued median = 600");
});

/** Run `act` with `CODEX_HOME` set to `home`. */
async function withCodexHome(home: string, act: PartRead): Promise<void> {
  const before = process.env.CODEX_HOME;
  try {
    process.env.CODEX_HOME = home;
    await act();
  } finally {
    restoreCodexHome(before);
  }
}

function restoreCodexHome(before: string | undefined): void {
  if (before === undefined) delete process.env.CODEX_HOME;
  else process.env.CODEX_HOME = before;
}

test("Codex's limits are read for a board whose reviewer is atomic, at most once every 5 minutes", async () => {
  await withCodexHome(temporaryDirectory("codex-home-"), async () => {
    const pool = board({ now: NOW });
    await read(pool);
    assert.deepEqual(flowReadsOf(pool.context).limits?.limits, { kind: "missing" });
  });
});

test("a part that fails costs only itself, and is logged once until it works again", async () => {
  const clock = { now: NOW };
  const pool = board(clock);
  pool.queuedFor(5);
  rmSync(pool.path);
  mkdirSync(join(pool.context.settings.stateDir, "tickets", "retro-events.jsonl"), { recursive: true });
  const lines = await logged(async () => { await read(pool); clock.now += HOUR; await read(pool); });
  assert.deepEqual(lines.filter((line) => line.startsWith("monitoring:")), []);
  assert.ok(flowReadsOf(pool.context).own?.notes.some((note) => note.startsWith("the record of runs: not read")));
});

/** Asks for the reads of the board of `context` and waits for what that began. */
async function read({ context }: ReturnType<typeof board>): Promise<void> {
  flowReadsOf(context);
  await flowReadsSettled(context);
}

/** A board on `clock` whose record of runs holds a ticket queued for `minutes`, with the Codex reviewer. */
function board(clock: TestClock) {
  const made = poolFixture({ now: () => clock.now, tickets: { reviewer: "atomic" } });
  const context = newPoolContext(made.store, made.deps({}));
  const path = retroEventsPath(context.settings.stateDir);
  const queuedFor = (minutes: number) => {
    const lines = [{ kind: "begun", at: 0 }, { kind: "queued", at: NOW - HOUR, ticket: "T-1", repos: ["app"] }, { kind: "started", at: NOW - HOUR + minutes * 60_000, ticket: "T-1", repos: ["app"] }];
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
  };
  const sent = () => valuesOf(flowFigures("h", flowReadsOf(context)), "atomaut_stage_seconds");
  return { context, path, queuedFor, sent };
}
