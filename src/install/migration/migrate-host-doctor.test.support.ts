/**
 * Test support: `doctor` run as a process of its own on a host file, for the migration's end-to-end files.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

export const DOCTOR = fileURLToPath(new URL("../doctor.ts", import.meta.url));

/** `doctor --fix`, then `doctor`, on a copy of the host file `file`, called `name`: the move is made and no alias row is left. */
export function assertFixLeavesNoAlias(name: string, file: object): void {
  const host = join(temporaryDirectory("doctor-copy-"), "host.json");
  writeFileSync(host, JSON.stringify(file, null, 2));
  const environment = plainDoctorEnvironment(host);
  const fix = spawnSync(process.execPath, [DOCTOR, "--fix"], { env: environment, encoding: "utf8", timeout: 120_000 });
  assert.match(fix.stdout, /moved, and the old file is kept at/, `${name}: ${fix.stdout}${fix.stderr}`);
  const plain = spawnSync(process.execPath, [DOCTOR], { env: environment, encoding: "utf8", timeout: 120_000 });
  assert.doesNotMatch(plain.stderr, /REFUSED|ProjectDeclarationRefusalError/, name);
  assert.doesNotMatch(plain.stdout, /^FAIL {2}alias /m, `${name}: an alias row remains`);
  assert.match(plain.stdout, /tracker \(linear\)/, `${name}: the tracker's provider row is there`);
}

/**
 * The environment a `doctor` child runs with: the host file it names, and no ticket run (`ATOMAUT_TICKET` unset), as a plain shell has it. Its PATH is the system's alone and its HOME and
 * browsers folder are the host file's, so doctor finds no `claude`, `herdr` or Chromium of this machine's and starts as many programs on every one. A `gh` of its own, which refuses every call, comes first:
 * that PATH leaves the test run's `gh` guard behind, and a machine with a `gh` in `/usr/bin` would run it, leaving its cache in this file's TMPDIR.
 * @param host the path of the host file the child reads
 */
export function plainDoctorEnvironment(host: string): Record<string, string | undefined> {
  writeFileSync(join(dirname(host), "gh"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const environment: Record<string, string | undefined> = { ...process.env, PATH: `${dirname(host)}:/usr/bin:/bin`, HOME: dirname(host), PLAYWRIGHT_BROWSERS_PATH: dirname(host), ATOMAUT_HOST: host };
  delete environment.ATOMAUT_TICKET;
  return environment;
}
