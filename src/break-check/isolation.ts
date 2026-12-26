/**
 * What keeps a run of the tests away from the host's user manager (HEY-439): broken code acts on the real host, and a fault once started a unit named `undefined.scope` there. The run gets a stand-in that
 * refuses to start a unit, and is not told where the manager is, so that nothing in it reaches the manager by another way. Its tests see a host that can make no scope.
 */
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";

/** What tells a program where the user's manager is. */
const WAYS_TO_THE_MANAGER = ["DBUS_SESSION_BUS_ADDRESS", "XDG_RUNTIME_DIR"];
const STAND_IN = '#!/bin/sh\necho "atomaut break-check: a run of the tests starts no unit" >&2\nexit 1\n';
const RUNNABLE = 0o755;

/** Write the stand-in under `directory`, and answer what a test command is started through. */
export async function isolationOf(directory: string): Promise<string[]> {
  const standIns = join(directory, "stand-ins");
  const standIn = join(standIns, "systemd-run");
  await mkdir(standIns, { recursive: true });
  await writeFile(standIn, STAND_IN);
  await chmod(standIn, RUNNABLE);
  const unset = WAYS_TO_THE_MANAGER.flatMap((name) => ["-u", name]);
  return ["env", ...unset, `PATH=${standIns}${delimiter}${process.env.PATH}`];
}
