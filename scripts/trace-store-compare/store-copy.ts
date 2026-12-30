/**
 * The copy of the live store and its ingest state that one run is made over.
 */

import { closeSync, copyFileSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, truncateSync,writeFileSync } from "node:fs";
import { dirname,join } from "node:path";

import type { Comparison } from "../trace-store-compare.types.ts";
import type { Mode } from "./store-copy.types.ts";

const NEWLINE = 0x0a;

/** A copy of the `live` store and its state, under `name` in `work`, for one run at `now`: the state's file names are the `moved` ones, in the snapshot, and its hourly clock is set for `mode`. */
export function copyStore({ live, work, moved, now }: Comparison, name: string, mode: Mode): string {
  const store = join(work, name, "events.ndjson");
  mkdirSync(dirname(store), { recursive: true });
  const state = existsSync(stateOf(live.store)) ? JSON.parse(readFileSync(stateOf(live.store), "utf8")) : null;
  copyFileSync(live.store, store);
  endAtALine(store);
  if (state !== null) {
    const files = renamed(state.files, new Map(moved));
    writeFileSync(stateOf(store), JSON.stringify({ ...state, files, lastRekeyAt: mode === "hourly" ? 0 : now }));
  }
  return store;
}

function stateOf(store: string): string {
  return `${store}.ingest-state.json`;
}

/** Cuts off what a writer had only half appended when the `store` was copied. */
function endAtALine(store: string): void {
  const fd = openSync(store, "r");
  const byte = Buffer.alloc(1);
  let size = fstatSync(fd).size;
  while (size > 0 && readSync(fd, byte, 0, 1, size - 1) === 1 && byte[0] !== NEWLINE) size -= 1;
  closeSync(fd);
  truncateSync(store, size);
}

function renamed(files: Record<string, unknown>, names: Map<string, string>) {
  return Object.fromEntries(Object.entries(files).map(([file, entry]) => [names.get(file) ?? file, entry]));
}

/** The old code checks for duplicates only on an hourly run, so the clock of its copy at `store` is set back. */
export function setBackHourlyClock(store: string): void {
  if (!existsSync(stateOf(store))) return;
  const state = JSON.parse(readFileSync(stateOf(store), "utf8"));
  writeFileSync(stateOf(store), JSON.stringify({ ...state, lastRekeyAt: 0 }));
}
