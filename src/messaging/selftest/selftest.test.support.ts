// @ts-check
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import type { LedgerLine } from "../ledger/ledger.types.ts";


export const START = Date.parse("2026-10-05T10:00:00Z");
export const DEEP = 10;
export const EXIT = { OK: 0, REFUSED: 1, QUEUED: 2 };
export const NOT_QUEUED_PREFIX = "NOT PROMPTED, AND NOT QUEUED: ";
export const WORKING = [{ label: "liaison", status: "working" }, { label: "ceo", status: "working" }];
export const IDLE = WORKING.map((agent) => ({ ...agent, status: "idle" }));

export const scratch = temporaryDirectoryForFile("messaging-selftest-");
export const directoryNumbers = (function* countFrom() {
  let count = 1;
  while (true) yield count++;
})();

/** @param path @returns {Record<string, any>[]} */
export const entries = (path: string): LedgerLine[] => (existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []);
export const handoffId = (session: string, prompt: string) =>`handoff/${session}/${createHash("sha256").update(prompt).digest("hex").slice(0, 8)}`;
export const attributed = (text: string, sender: string | null) =>`Sent to you by \`${sender}\`:\n\n${text}`;

/**
 * The queue as the tick leaves it once a seat has taken an entry: the entry is gone.
 * @param path the queue file the entry is taken from
 * @param id the handoff id of the entry the seat took
 */
export function take(path: string, id: string) {
  writeFileSync(path, entries(path).filter((entry) => entry.id !== id).map((entry) => `${JSON.stringify(entry)}\n`).join(""));
}


/**
 * An inbox already holding `count` orders for `session`.
 * @param path the queue file the orders are appended to
 * @param count how many orders the inbox already holds
 * @param session the session whose inbox is filled
 */
export function fillQueue(path: string, count: number, session: string) {
  for (let index = 0; index < count; index += 1) appendFileSync(path, `${JSON.stringify({ id: handoffId(session, `earlier ${index}`), session, prompt: `earlier ${index}`, queuedAt: START })}\n`);
}

/** @param stem the name's start @returns a home directory path in the scratch directory that no other test has used: `<stem>-<n>` */
export function freshHome(stem: string): string { return join(scratch, `${stem}-${directoryNumbers.next().value}`); }
