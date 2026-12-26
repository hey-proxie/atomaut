/**
 * #681 and #1003: the host read for real, with `ps`, `vm_stat` and a `PATH` whose `sysctl` refuses.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { chmodSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { HostRead } from "./host-contention.types.ts";
import { hostState, topConsumers } from "../../queue/queue-table.ts";

/**
 * #1003: THE SECOND HALF OF THAT TEST COMPARED TWO SAMPLES OF A MOVING QUANTITY, AND SO FAILED UNDER LOAD.
 *
 * It read `assert.equal(host.load, oneMinute, "hostState reports that same number, unmediated")`, where
 * `oneMinute` came from this file's own `loadavg()` and `host.load` from `hostState()`'s — two calls, two
 * instants. On a quiet host they agree; on a busy one they do not, and a parallel `npm test` is exactly
 * when the machine is busy. **Measured on one failing run: 20.875 against 19.92.** It cost three sessions a
 * diagnosis in one evening, each on a branch that does not touch this file.
 *
 * A TOLERANCE WOULD BE THE WRONG FIX. #681's subject is a MECHANISM — `hostState` must read `os.loadavg()`
 * rather than shelling out to `sysctl`, which lives in `/usr/sbin` and returned nothing for ninety minutes
 * on a host whose real load was 15.08 against a ceiling of 12, while the table printed `load ?` beside
 * "the host is fine". Equality of two live samples was a way of showing the number came from the same
 * place; it cannot show that, and a tolerance would only make the false failure rarer while proving no
 * more. So the mechanism is asserted directly: put a `sysctl` on `PATH` that SHOUTS if anything runs it,
 * and read the load anyway.
 */
const SYSCTL_MARKER = join(tmpdir(), `a11y-1003-sysctl-ran.${process.pid}`);

/** A `PATH` whose first entry holds a `sysctl` that records being run and fails. */
function pathWithShoutingSysctl(): string {
  const directory = temporaryDirectory("a11y-1003-");
  writeFileSync(join(directory, "sysctl"), `#!/bin/sh
touch ${SYSCTL_MARKER}
echo "sysctl was run" >&2
exit 97
`);
  chmodSync(join(directory, "sysctl"), 0o755);
  return `${directory}:${process.env.PATH ?? ""}`;
}

function readUnderPath<T>(path: string, read: HostRead<T>): T {

  const realPath = process.env.PATH;
  try {
    process.env.PATH = path;
    return read();
  } finally {
    process.env.PATH = realPath;
  }
}

test("#1003: hostState's load survives a PATH whose `sysctl` refuses -- the mechanism, not two samples", () => {
  rmSync(SYSCTL_MARKER, { force: true });
  const host = readUnderPath(pathWithShoutingSysctl(), hostState);
  if (host === null) return;
  assert.equal(typeof host.load, "number");
  assert.ok(!Number.isNaN(host.load) && host.load >= 0,
    `hostState read the load as ${host.load} with a refusing sysctl on PATH -- it is shelling out again`);
  assert.equal(existsSync(SYSCTL_MARKER), false,
    "hostState ran `sysctl` for the load. That is #681's own defect returning: /usr/sbin is not on the "
    + "PATH a node script inherits from a shell with a minimal one, and the failure is silent");
});

test("#681 topConsumers reads real percentages -- not the 0.0 a single top sample returns", () => {
  const consumers = topConsumers();
  if (consumers === null) return;
  assert.ok(consumers.length > 0, "something is always using the CPU");
  assert.ok(consumers.some((c) => c.cpu > 0),
    "every process reading 0.0% is the `top -l 1` signature, not a measurement");
  assert.ok(consumers.every((c) => !c.command.includes("/")),
    "the basename is what a reader recognises, not 96 characters of framework path");
  for (let i = 1; i < consumers.length; i += 1) {
    assert.ok(consumers[i - 1].cpu >= consumers[i].cpu, "sorted by cost, so the top one is the cause");
  }
});

test("#681 gitProcessCount: pgrep's exit 1 is a real ZERO, and any other failure is null", () => {
  const host = hostState();
  if (host === null) return;
  assert.ok(host.gitProcesses === null || typeof host.gitProcesses === "number");
  assert.notEqual(host.gitProcesses, null,
    "pgrep exists on this machine, so the count is a number even when it is 0");
});
