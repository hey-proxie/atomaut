/**
 * A MODEL of what the board on `agents` recorded (HEY-660): each program started from the board's thread holds it for the {@link HELD_MS} of the hold logged there at 11:34 UTC on 1 January 2027, in `execFile`.
 * It holds from when the file of `HOST_BURST_HOLD` is there, so the board starts as it does. A program started on another thread holds nothing here.
 * The stand-in `herdr` of `HOST_BURST_HERDR` is made to list the panes of `HOST_BURST_LISTING`, so the board takes the seeded running tickets as at work.
 */
import { ChildProcess } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { isMainThread } from "node:worker_threads";

import type { Spawnable } from "./host-read-burst.preload.types.ts";

const HELD_MS = 1160;

if (isMainThread) {
  listPanes(process.env.HOST_BURST_HERDR, process.env.HOST_BURST_LISTING);
  holdStarts(process.env.HOST_BURST_HOLD);
}

function listPanes(herdr: string | undefined, listing: string | undefined): void {
  if (herdr === undefined || listing === undefined || !existsSync(herdr)) return;
  const listed = `#!/bin/sh\ncase "$*" in *"workspace list"*) cat '${listing}'; exit 0 ;; esac\n`;
  writeFileSync(herdr, readFileSync(herdr, "utf8").replace("#!/bin/sh\n", () => listed));
}

function holdStarts(flag: string | undefined): void {
  if (flag === undefined) return;
  const prototype = ChildProcess.prototype as unknown as Spawnable;
  const { spawn } = prototype;
  prototype.spawn = new Proxy(spawn, {
    apply(target, child, options) {
      if (existsSync(flag)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, HELD_MS);
      return Reflect.apply(target, child, options);
    },
  });
}
