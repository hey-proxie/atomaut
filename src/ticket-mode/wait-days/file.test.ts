// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a pool over fakes, its own state folder
/** HEY-33: the board writes the record of queued waits from its pass, and it outlasts a restart. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { loadWaitDays, noteWaitDay, waitDaysPath } from "./file.ts";
import { at } from "./wait-days-fixture.ts";

/** A pool whose clock the test sets, with its state folder's record. */
function pool() {
  const clock = { now: at("12:00", 16) };
  const fixture = poolFixture({ now: () => clock.now });
  mkdirSync(fixture.settings.stateDir, { recursive: true });
  return { clock, fixture, path: waitDaysPath(fixture.settings.stateDir) };
}

const daysAt = (path: string): string[] => Object.keys(loadWaitDays(path)?.days ?? {});

test("HEY-33: a pass records its day, and both days are still listed after a restart", async () => {
  const { clock, fixture, path } = pool();
  await fixture.pool.tick();
  clock.now = at("12:00", 17);
  await fixture.pool.tick();
  assert.deepEqual(daysAt(path), ["2026-12-16", "2026-12-17"]);
  const restarted = fixture.restart({ now: () => at("12:00", 18) });
  await restarted.tick();
  assert.deepEqual(daysAt(path), ["2026-12-16", "2026-12-17", "2026-12-18"]);
  assert.equal(loadWaitDays(path)?.since, "2026-12-16");
});

test("HEY-33: a pass does not make a state folder that is not there", async () => {
  const stateDirectory = join(temporaryDirectory("wait-days-none-"), "state");
  noteWaitDay({ settings: { stateDir: stateDirectory } } as PoolContext, emptyQueue(1), at("12:00"));
  assert.equal(existsSync(stateDirectory), false);
});

test("HEY-33: a record that cannot be read is left as it is, and the pass goes on", async () => {
  const { fixture, path } = pool();
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "not a record");
  await fixture.pool.tick();
  assert.equal(readFileSync(path, "utf8"), "not a record");
  assert.equal(fixture.entry("NBF-1").phase, "running");
});
