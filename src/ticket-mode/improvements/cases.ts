/** The cases a proposal is tried on (HEY-642): every captured holdout case but those of the tickets that showed the problem, so a change is proven on cases it was not written for. */
import { existsSync, readdirSync } from "node:fs";

import { casesDirectory } from "../../ticket-eval/capture/capture.ts";
import { selectedCases } from "../../ticket-eval/run/cases.ts";
import type { Problem, RankInput } from "./rank.types.ts";

/** The keys of the holdout cases under `stateDirectory` that are of none of the tickets in `evidence`. */
export function heldOutCases(stateDirectory: string, evidence: readonly string[]): string[] {
  const directory = casesDirectory(stateDirectory);
  const captured = existsSync(directory) ? readdirSync(directory).filter((name) => !name.startsWith(".")) : [];
  if (captured.length === 0) return [];
  return selectedCases(stateDirectory, { cases: captured.toSorted((one, two) => one.localeCompare(two)), set: null })
    .filter(({ key, split }) => split === "holdout" && !evidence.includes(key)).map(({ key }) => key);
}

/**
 * Every ticket on record that showed the problem `fingerprint`, also before the ranked window: a ticket the change could have been written from. `tickets` are those the ranking counted, and
 * `sendBacks`, `lessons` and `ticketByPull` are what it was counted from.
 */
export function evidenceTickets({ fingerprint, tickets }: Problem, { sendBacks, lessons, ticketByPull }: RankInput): string[] {
  const sentBack = sendBacks.filter(({ kind, reason }) => kind !== "held" && `send-back:${reason}` === fingerprint).flatMap(({ url }) => ticketByPull.get(url) ?? []);
  const cited = lessons.filter(({ repository, id }) => `lesson:${repository}:${id}` === fingerprint).flatMap(({ runs }) => runs.map((run) => run.slice(0, run.lastIndexOf("@"))));
  return [...new Set([...tickets, ...sentBack, ...cited])].toSorted((one, two) => one.localeCompare(two));
}
