/** HEY-600: doctor's messaging rows follow the `stateDir` of the host file doctor was given. The voice rows start programs, so this is an end-to-end file. */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { messagingChecksOfFile } from "./messaging-state.ts";

test("HEY-600: doctor's messaging rows read the state directory of the host file doctor was given", async () => {
  const [home, declared] = [temporaryDirectory("messaging-state-"), temporaryDirectory("messaging-state-")];
  const host = join(temporaryDirectory("messaging-state-"), "host.json");
  writeFileSync(host, JSON.stringify({ clones: { app: "/tmp/app" }, tickets: { messaging: { provider: "voice" } }, stateDir: declared }));
  mkdirSync(join(declared, "voice"));
  writeFileSync(join(declared, "voice", "microphone.json"), JSON.stringify({ state: "silent", binary: "/usr/bin/node", pid: process.pid, at: "2026-12-15T10:00:00.000Z" }));
  const unreachable = (() => Promise.reject(new Error("connection refused"))) as typeof fetch;
  const rows = await messagingChecksOfFile(host, { env: { PATH: "/nonexistent" }, home, fetch: unreachable });
  assert.match(rows.find((row) => row.name === "voice listener microphone")?.detail ?? "", /hears only digital silence/);
});
