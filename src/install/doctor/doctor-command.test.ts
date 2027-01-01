/** HEY-639: `doctor` with none of the new options reports the install as before, and the new options are refused where they do not fit. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { CommandStopError } from "../../lib/processes/command-end.ts";
import { inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import { diagnose } from "./diagnose.ts";
import { doctorCommand } from "./doctor-command.ts";
import { dependencies } from "./fake-machine-fixture.ts";
import { report } from "./report.ts";

test("HEY-639: doctor with no new option prints the install report and exits by its rows", async () => {
  const checks = await diagnose(dependencies());
  const ran = await inProcess(async () => { await doctorCommand([], () => dependencies()); });
  assert.equal(ran.stdout, `${report(checks)}\n`);
  assert.equal(ran.status, checks.every((check) => check.ok) ? 0 : 1);
});

test("HEY-639: --fix --dry-run is not refused, reports nothing and ends at once", async () => {
  const ends: string[] = [];
  await inProcess(async () => { ends.push(await doctorCommand(["--fix", "--dry-run"], () => dependencies())); });
  assert.deepEqual(ends, ["now"]);
});

test("HEY-639: --instructions takes no --fix, --json needs --instructions, and --dry-run still needs --fix", async () => {
  for (const [options, message] of [[["--instructions", "--fix"], /only reads/v], [["--json"], /needs it/v], [["--dry-run"], /needs --fix/v]] as const) {
    await assert.rejects(doctorCommand([...options], () => dependencies()), (error: unknown) => error instanceof CommandStopError && error.exitCode === 2 && message.test(error.message));
  }
});
