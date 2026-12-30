/**
 * The nudge memory the stall check keeps in `claim-stalls.json` between ticks: what each row's last reading left behind, and the atomic writes of it.
 */
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import type { TextWriter } from "./write-json-object.types.ts";

/**
 * Write a memory ATOMICALLY (a temp file and a rename), because two processes read these files -- the gate and the tick -- and a
 * half-written one must read as the previous one, and never as an empty object.
 * @param path the file's path
 * @param state the object written as JSON
 * @param writer writes the text, so a test writes nowhere
 */
export function writeJsonObject(path: string, state: object, writer: TextWriter = writeFileSync) {
  mkdirSync(dirname(path), { recursive: true });
  writer(`${path}.tmp`, `${JSON.stringify(state)}\n`);
  renameSync(`${path}.tmp`, path);
}
