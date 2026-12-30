import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import type { HostReads } from "../../../host/hang-settings.types.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { firstLogTime, hangDifference, liveHostAlertReads } from "./machine-reads.ts";

/** The reads of a host whose hang file holds `file` (null: there is none) and whose live values are `live`. */
function hangHost(file: string | null, live: string): HostReads {
  return { readFile: (path) => { if (path.startsWith("/proc/")) return live; if (file === null) throw Object.assign(new Error("no such file"), { code: "ENOENT" }); return file; }, listDir: () => [] };
}
const WANTED = "kernel.softlockup_panic = 0\nkernel.panic_on_rcu_stall = 1\nkernel.panic_on_oops = 1\nkernel.panic = 10\n";

test("HEY-35: the live reads name the job under the primary project's own unit prefix, the one the install writes the timer under", () => {
  const root = temporaryDirectory("host-alerts-prefix-");
  const settings = join(root, "settings");
  mkdirSync(join(settings, ".agent-org"), { recursive: true });
  writeFileSync(join(settings, ".agent-org/project.json"), JSON.stringify({ units: { prefix: "widgets-" } }));
  const hostFile = (host: object): string => {
    writeFileSync(join(root, "host.json"), JSON.stringify(host));
    return join(root, "host.json");
  };
  const projects = [{ id: "widgets", checkout: join(root, "checkout"), settings }];
  assert.equal(liveHostAlertReads(hostFile({ primary: "widgets", projects })).unitPrefix, "widgets-");
  assert.equal(liveHostAlertReads(hostFile({ clones: {} })).unitPrefix, undefined, "a ticket-only host has no project, so no job to name");
  assert.equal(liveHostAlertReads(join(root, "no-such-host.json")).unitPrefix, undefined, "a host file that cannot be read does not stop the board");
});

test("A11-279: firstLogTime reads the first line's time out of journalctl's short-unix output, in ms", () => {
  assert.equal(firstLogTime("1792941622.123456 agents kernel: watchdog: BUG: soft lockup - CPU#8 stuck for 26s! [ioq-2:717575]\n1792941700.5 agents kernel: watchdog: BUG: soft lockup - CPU#8 stuck for 22s!\n"), 1_792_941_622_123);
  assert.equal(firstLogTime(""), undefined);
  assert.equal(firstLogTime("-- No entries --\n"), undefined);
});

test("A11-279: the hang settings alert says what differs on a host that has the file, and is silent on one that has none (a laptop, a CI runner)", () => {
  const hungHost = hangHost(WANTED.replace("softlockup_panic = 0", "softlockup_panic = 1"), "0");
  assert.match(hangDifference(hungHost) ?? "", /softlockup_panic = 1, wanted 0/);
  assert.equal(hangDifference(hangHost(null, "1")), undefined, "no file: not set up for it, so not drifted");
});
