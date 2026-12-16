// @ts-check
/** The machine's own reads and calls for a run's scope (HEY-141): `busctl` and `/proc` */
import { execFile } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import type { ScopeSeams } from "./scope.ts";

/** The longest one `busctl` call is waited for. */
const BUSCTL_MS = 10_000;

/** `busctl` with `args`, run without holding the loop; rejects with the first line it said. */
const busctl = (args: readonly string[]): Promise<void> => new Promise((done, failed) => {
  execFile("busctl", [...args], { timeout: BUSCTL_MS }, (err, _stdout, stderr) => {
    if (err === null) done();
    else failed(new Error(stderr.trim().split("\n")[0] || err.message));
  });
});

export function liveScopeSeams(): ScopeSeams {
  return { busctl, read: (path) => readFileSync(path, "utf8"), list: (path) => readdirSync(path), write: (path, text) => writeFileSync(path, text), wait: (ms) => wait(ms) };
}
