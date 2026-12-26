/**
 * The stand-ins a real gate or wake process runs over when a test wants a full disk: the preload for `statfs`, and the `journalctl` and `herdr` on `PATH`.
 */
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const STUB_MODE = 0o755;

/**
 * A preload that makes `statfsSync` report no free inodes, so the real gate sees the outage, and makes `statSync` report `/tmp` on the filesystem of `/`.
 * Without the second, whether the gate says one line for both or one for each depends on the machine: a host whose `/tmp` is a tmpfs says two.
 */
const PRELOAD = "const fs = require('node:fs');\n"
  + "fs.statfsSync = () => ({ bsize: 4096, blocks: 1000, bavail: 700, files: 1000, ffree: 0 });\n"
  + "const realStatSync = fs.statSync;\n"
  + "fs.statSync = (path, ...rest) => realStatSync(path === '/tmp' ? '/' : path, ...rest);\n"
  + "require('node:module').syncBuiltinESMExports();\n";

/**
 * The journal of one line repeating for 35 complete ticks, so the gate has an order that does not depend on the machine it runs on: the real journal and a CI checkout's state both vary.
 * Only the repeating-line order is stubbed; the disk order under test is still the gate's own.
 */
const JOURNAL_TICKS = 35;
const tickLines = (tick: number): string => {
  const at = `2026-10-02T10:${String(tick).padStart(2, "0")}`;
  return `${at}:00+00:00 host systemd[1]: Starting a11ign-work-tick.service - one tick of the org.\n`
    + `${at}:01+00:00 host node[1]: a standing fault the stub repeats every tick\n`
    + `${at}:02+00:00 host systemd[1]: Finished a11ign-work-tick.service - one tick of the org.\n`;
};
export const STUB_JOURNAL = Array.from({ length: JOURNAL_TICKS }, (_, tick) => tickLines(tick)).join("");
/** A `journalctl` that prints {@link STUB_JOURNAL}. */
const JOURNALCTL = `#!/bin/sh\ncat <<'END'\n${STUB_JOURNAL}END\n`;

/**
 * Writes the preload and the stub `journalctl` into `dir`, and returns the preload's path.
 * @param directory the folder that goes first on `PATH`
 */
export function fullDiskIn(directory: string): string {
  writeFileSync(join(directory, "journalctl"), JOURNALCTL);
  chmodSync(join(directory, "journalctl"), STUB_MODE);
  const preload = join(directory, "preload.cjs");
  writeFileSync(preload, PRELOAD);
  return preload;
}
