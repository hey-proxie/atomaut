/** The drain over a real `herdr` program, which answers as it does on a host where the seats' session is not running. */
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { queueHandoff, readHandoffs } from "../ticket-mode/seat-prompt/handoff-queue.ts";
import { createSeatDrain } from "./seat-drain.ts";

const NO_SERVER = '{"id":"cli:agent:wait","error":{"code":"server_not_running","message":"no herdr server is running at /h/sessions/org/herdr.sock"}}';

/** Puts a `herdr` first on PATH that refuses every call with `refusal`, until the test ends. */
function refusingHerdr(refusal: string): void {
  const directory = temporaryDirectory("seat-drain-herdr-");
  writeFileSync(join(directory, "herdr"), `#!/bin/sh\nprintf '%s\\n' '${refusal}' >&2\nexit 1\n`);
  chmodSync(join(directory, "herdr"), 0o755);
  const path = process.env.PATH;
  process.env.PATH = `${directory}:${path ?? ""}`;
  after(() => { process.env.PATH = path; });
}

/** Collects what this process writes to stderr, until the test ends. */
function collectedStderr(): string[] {
  const written: string[] = [];
  const write = process.stderr.write;
  process.stderr.write = ((chunk: unknown) => { written.push(String(chunk)); return true; }) as typeof process.stderr.write;
  after(() => { process.stderr.write = write; });
  return written;
}

test("a session that is not running is said once, as info and in herdr's words, however often the order is tried, and the order stays queued", async () => {
  const queuePath = join(temporaryDirectory("seat-drain-queue-"), "queue");
  queueHandoff(queuePath, { session: "liaison", prompt: "the chairman's message", decision: true });
  const drain = createSeatDrain({ session: "org" });
  refusingHerdr(NO_SERVER);
  const written = collectedStderr();
  await drain("liaison", queuePath);
  await drain("liaison", queuePath);
  assert.equal(written.length, 1, written.join(""));
  assert.match(written[0], /^messaging: the order queued for liaison is not delivered yet, and is tried again every minute: .*server_not_running.* level=info\n$/);
  assert.equal(readHandoffs(queuePath).length, 1);
});
