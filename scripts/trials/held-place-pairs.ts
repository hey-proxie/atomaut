// @ts-check
/**
 * Which pairs of findings the place rule joins and the title rule does not (HEY-628), so that each can be read before the rule is trusted: `node scripts/trials/held-place-pairs.ts [--all] [<state directory>]`. It reads
 * `held-filings.json` and each run's `found-on-path.json`, and writes nothing. `--all` compares every finding on the host, held or not. It imports only this repository's own files, so it runs from a clone with no
 * `node_modules`. It needs `ATOMAUT_HOST`, set as the board's units set it: without it the settings the imports load refuse to start.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { stateEntryPath } from "../../src/host/host-config.ts";
import { findingHash, FOUND_FILE, parseFindings } from "../../src/ticket-mode/board-filing/agent-filing/found.ts";
import type { Finding } from "../../src/ticket-mode/board-filing/agent-filing/found.types.ts";
import { groupHeld, loadHeld } from "../../src/ticket-mode/board-filing/held/held.ts";
import type { HeldEntry } from "../../src/ticket-mode/board-filing/held/held.types.ts";
import { placeOf, sharedMarks } from "../../src/ticket-mode/board-filing/held/place.ts";
import { FOUND_PREFIX } from "../../src/ticket-mode/board-filing/ledger.ts";
import type { Compared } from "./held-place-pairs.types.ts";

const arguments_ = process.argv.slice(2);
const isAll = arguments_.includes("--all");
const stateDirectory = arguments_.find((argument) => !argument.startsWith("--")) ?? stateEntryPath("");

/** The held findings of `directory` with the place their run's file names, or with `--all` every finding. */
function compared(directory: string): Compared {
  const written = findingsIn(directory);
  if (isAll) return { entries: written.values().toArray(), unread: 0 };
  const held = loadHeld(directory).filter(({ id }) => id.startsWith(FOUND_PREFIX));
  const entries = held.map((entry) => ({ ...entry, place: entry.place ?? written.get(entry.id)?.place }));
  return { entries, unread: held.filter(({ id, place }) => place === undefined && !written.has(id)).length };
}

/** The findings of every run's file under `directory`, by id, each as the pass would hold it. */
function findingsIn(directory: string): Map<string, HeldEntry> {
  const tickets = join(directory, "tickets");
  const runs = existsSync(tickets) ? readdirSync(tickets) : [];
  return new Map(runs.flatMap((runKey) => {
    const path = join(tickets, runKey, FOUND_FILE);
    return existsSync(path) ? parseFindings(readFileSync(path, "utf8"), runKey).findings.map((found) => entryOf(runKey, found)) : [];
  }).map((entry) => [entry.id, entry]));
}

/** The finding `found` of the run `runKey`, held by the cap unless its own marks say a person decides it. */
function entryOf(runKey: string, found: Finding): HeldEntry {
  const { title, escalation, single } = found;
  const place = placeOf(found);
  const seenOnce = single === undefined ? "cap" : (`one-${single}` as const);
  return { id: `${FOUND_PREFIX}${runKey}:${findingHash(title)}`, title, runKey, why: escalation === null ? seenOnce : "escalation", escalation, since: null, ...(place !== undefined && { place }) };
}

/** Whether the place rule alone joins `one` and `other`, under the guards of `groupHeld`: the titles given here share no word. */
const isJoinedByPlace = (one: HeldEntry, other: HeldEntry): boolean => groupHeld([{ ...one, title: "first" }, { ...other, title: "second" }]).length === 1;

const { entries, unread } = compared(stateDirectory);
const byTitle = groupHeld(entries.map(({ place: _, ...entry }) => entry));
const groupOfId = new Map(byTitle.flatMap(({ members }, index) => members.map(({ id }) => [id, index])));
const pairs = entries.flatMap((one, index) => entries.slice(index + 1).filter((other) => groupOfId.get(one.id) !== groupOfId.get(other.id) && isJoinedByPlace(one, other)).map((other) => [one, other] as const));

process.stdout.write(`${stateDirectory}: ${entries.length} ${isAll ? "findings" : "held findings"} read, ${unread} with no text; ${pairs.length === 0 ? "no new pair" : `${pairs.length} new pairs`}\n`);
for (const [one, other] of pairs) {
  const marks = one.place && other.place && sharedMarks(one.place, other.place);
  process.stdout.write(`\n${one.id}\n  ${one.title}\n${other.id}\n  ${other.title}\n  shared: ${JSON.stringify(marks)}\n`);
}
