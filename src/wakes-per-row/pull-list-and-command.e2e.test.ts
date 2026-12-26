/** `wakes-per-row.ts` started as a program: what only a real entry module shows (`pull-list-and-command.test.ts` holds the rest). */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { hostFileWithoutStateDirectory } from "../lib/stand-ins/undeclared-host-fixture.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";

/**
 * The script run as a command, with `gh` replaced by a stub that runs `ghBody` and a `HOME` holding the empty sources it reads.
 * @param ghBody the shell body of the stub `gh`
 */
function runCommand(ghBody: any) {
  const home = temporaryDirectory("wakes-per-row-");
  writeFakeHome(home, ghBody);
  return spawnWakesPerRow(home);
}

function writeFakeHome(home: string, ghBody: any) {
  mkdirSync(join(home, "bin"));
  mkdirSync(join(home, ".claude", "projects"), { recursive: true });
  mkdirSync(join(home, ".cache", "atomaut"), { recursive: true });
  for (const file of ["wake-ledger", "spare-cycles"]) writeFileSync(join(home, ".cache", "atomaut", file), "");
  writeFileSync(join(home, ".cache", "atomaut", "spare-instances.json"), "{}");
  writeFileSync(join(home, "bin", "gh"), `#!/bin/sh\n${ghBody}\n`);
  chmodSync(join(home, "bin", "gh"), 0o755);
}

function spawnWakesPerRow(home: string) {
  const script = fileURLToPath(new URL("../commands/readings/wakes-per-row-cli.ts", import.meta.url));
  return spawnSync(process.execPath, [script, "--from", "2026-10-04T00:00:00Z", "--to", "2026-10-04T13:00:00Z", "--repos", "a11ign/a11ign"], {
    encoding: "utf8", timeout: 60_000, env: { ...process.env, HOME: home, ATOMAUT_HOST: hostFileWithoutStateDirectory(), PATH: `${join(home, "bin")}:${process.env.PATH}` },
  });
}

test("run as a command it prints the reading and exits 0: the entry module's top-level await must not wait on the `trace` import that imports it back", () => {
  const run = runCommand("echo '[]'");
  assert.equal(run.status, 0, `exit ${run.status}, stderr: ${run.stderr}`);
  assert.match(run.stdout, /merged rows/i, "the reading was printed");
});
