/** HEY-600: `update-tool` reaches the migrations by one program of the release it moved to, so that program moves the declared directory's state too. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

const PROGRAM = fileURLToPath(new URL("migrate-host-file.ts", import.meta.url));

test("HEY-600: the program `update-tool` runs moves the ledger into the declared state directory", () => {
  const home = temporaryDirectory("declared-state-program-");
  const declared = join(home, "srv");
  const host = join(home, "host.json");
  writeFileSync(host, JSON.stringify({ stateDir: declared }));
  const old = join(home, ".local", "state", "atomaut", "messaging");
  mkdirSync(old, { recursive: true });
  writeFileSync(join(old, "ledger.jsonl"), "history");

  const run = spawnSync(process.execPath, [PROGRAM], { env: { ...process.env, HOME: home, ATOMAUT_HOST: host }, encoding: "utf8", timeout: 60_000 });

  const ledger = join(declared, "messaging", "ledger.jsonl");
  assert.equal(readFileSync(ledger, "utf8"), "history", run.stderr);
});
