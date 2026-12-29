import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { blockRecord, GH_BIN, HOST_FILE, PROJECT, wakeRecord } from "./freshness-cli.test.support.ts";

afterEach(() => forgetActivation());

const TRACE = fileURLToPath(new URL("../../commands/trace/trace-cli.ts", import.meta.url));

/** A scratch HOME for the CLI: a wake ledger, one transcript of one turn, and the places a run would write. */
function cliHome() {
  const directory = temporaryDirectory("freshness-cli-home-");
  mkdirSync(join(directory, ".local", "state", "atomaut"), { recursive: true });
  writeFileSync(join(directory, ".local", "state", "atomaut", "wake-ledger"), "");
  mkdirSync(join(directory, ".claude", "projects", "-proj"), { recursive: true });
  const transcript = join(directory, ".claude", "projects", "-proj", "worker.jsonl");
  writeFileSync(transcript, `${[wakeRecord("2026-10-04T10:00:00.000Z", "worker-9001"), blockRecord("2026-10-04T10:00:04.000Z", "msg_w")].join("\n")}\n`);
  const storePath = join(directory, "events.ndjson");
  const run = (...flags: string[]) => spawnSync(process.execPath, [TRACE, "--", ...flags, "--store", storePath], {
    encoding: "utf8", cwd: PROJECT, env: { PATH: `${GH_BIN}:/usr/bin:/bin`, HOME: directory, ATOMAUT_HOST: HOST_FILE },
  });
  return { dir: directory, transcript, storePath, run };
}

test("HEY-249: the unit's own entry runs to its end: it ingests and prints the store's line", () => {
  const fakeHome = cliHome();
  const ran = spawnSync(process.execPath, [fileURLToPath(new URL("../freshness.ts", import.meta.url)), "--store", fakeHome.storePath], {
    encoding: "utf8", cwd: PROJECT, env: { PATH: `${GH_BIN}:/usr/bin:/bin`, HOME: fakeHome.dir, ATOMAUT_HOST: HOST_FILE, ATOMAUT_BUDGET_RUN: "1:test" },
  });
  assert.equal(ran.status, 0, ran.stderr);
  assert.match(ran.stdout, /^trace store: /m);
});
