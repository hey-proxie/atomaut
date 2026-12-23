/**
 * The journal as the monitoring files read it: the secret patterns (one file, for Vector's filter and for `scan.ts`) and which unit a line is about.
 * @module
 */
import { readFileSync } from "node:fs";
import type { Readable } from "node:stream";
import { fileURLToPath } from "node:url";

export const MONITORING_DIR = fileURLToPath(new URL("../../host/monitoring", import.meta.url));

export interface SecretPattern {
  name: string;
  regex: string;
  ignoreCase?: boolean;
}

export function secretPatterns(): SecretPattern[] {
  return JSON.parse(readFileSync(`${MONITORING_DIR}/vector/secret-patterns.json`, "utf8")) as SecretPattern[];
}

/** The fields that name a line's unit, the first one present winning: systemd's own lines about a unit carry it in `USER_UNIT` or `UNIT`, not in the unit that wrote them. */
export const UNIT_FIELDS = ["USER_UNIT", "UNIT", "_SYSTEMD_USER_UNIT", "_SYSTEMD_UNIT", "SYSLOG_IDENTIFIER"] as const;

export function unitOf(entry: Record<string, unknown>): string {
  const named = UNIT_FIELDS.map((field) => entry[field]).find((value) => typeof value === "string" && value !== "");
  return typeof named === "string" ? named : "unknown";
}

/** The lines of a `journalctl -o json` `stream`, one for each entry. Split at newlines alone: `node:readline` also splits at U+2028, which a message may hold unescaped. */
export async function* linesOf(stream: Readable): AsyncGenerator<string> {
  let split = [""];
  for await (const chunk of stream.setEncoding("utf8")) {
    split = `${split.at(-1)}${String(chunk)}`.split("\n");
    yield* split.slice(0, -1);
  }
  yield* split.slice(-1).filter((last) => last !== "");
}
