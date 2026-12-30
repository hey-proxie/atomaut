/** HEY-600: the real queue program, in a home whose host file declares a `stateDir`: it lists the ask laid in the declared folder, and not the one laid only in the default. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";

const PROGRAM = fileURLToPath(new URL("session-queue.ts", import.meta.url));

/** Lay one ask with the id `id` in the queue of the state directory `stateDirectory`. */
function layAsk(stateDirectory: string, id: string): void {
  const messaging = join(stateDirectory, "messaging");
  mkdirSync(messaging, { recursive: true, mode: 0o700 });
  const ask = { id, askedAt: "2026-12-30T00:00:00.000Z", approvedByMessage: "1", what: "w", why: "y", resultWanted: "r" };
  writeFileSync(join(messaging, "chairman-session-queue.jsonl"), `${JSON.stringify(ask)}\n`);
}

test("HEY-600: `chairman:queue list` reads the queue of the declared state directory, not the default one", () => {
  const home = temporaryDirectory("queue-state-directory-");
  const declared = join(home, "declared");
  const host = join(home, "host.json");
  writeFileSync(host, JSON.stringify({ clones: { app: "/tmp/app" }, tickets: {}, stateDir: declared }));
  layAsk(declared, "q-declared");
  layAsk(join(home, ".local", "state", "atomaut"), "q-default");

  const run = spawnSync(process.execPath, [PROGRAM, "list"], { env: { ...process.env, HOME: home, ATOMAUT_HOST: host }, encoding: "utf8", timeout: 60_000 });

  assert.match(run.stdout, /^q-declared/m, run.stderr);
  assert.doesNotMatch(run.stdout, /q-default/);
});
