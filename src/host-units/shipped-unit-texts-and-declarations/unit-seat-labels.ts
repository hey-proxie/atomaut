import { readFileSync } from "node:fs";

import { ProjectDeclarationRefusalError } from "../../project/project-config.ts";
import { roleBriefPath } from "../../project/project-roles.ts";
import type { ShippedDependencies } from "./index.types.ts";
import type { RosterDocument, RosterEntry, SeatRosterSource } from "./unit-seat-labels.types.ts";

/**
 * The seats an auto-memory wrapper switches: the roster's standing seats, read from the project's roster file, for the `claude` script.
 */
/** The one standing seat that keeps its auto-memory (#3663, Done-when 1): it carries what a /clear would drop, and its index is cut instead. */
export const SEAT_KEEPING_AUTO_MEMORY = "ceo";

/** What a herdr label may hold, and what `host/claude` itself accepts: a name outside it could not match a label and must not reach the script. */
const SEAT_LABEL = /^[A-Za-z0-9._-]+$/;

/**
 * The roster's STANDING seats other than `ceo`, by the name herdr labels their workspace with: a `live` entry that is not `spare` and not a
 * family of instances (`worker-<n>`, whose instances carry `--settings` from `agentArgs`). TWO READINGS THAT ARE NOT "NONE" ARE KEPT APART: a
 * project whose declaration has no `roles` key has no roster by its own say (`project-roles.ts`: "or has none"), so it has no seats, `[]`; a
 * roster that could not be read or parsed is `null`, which is NOT the empty list, since an empty list renders a wrapper that switches nobody
 * and an unreadable roster must not install one.
 * @param [deps] @returns {string[] | null}
 * @param deps.projectRoot the projectRoot
 * @param deps.read the read
 */
export function autoMemorySeatLabels({ projectRoot, read = readFileSync }: ShippedDependencies = {}): string[] | null {
  const roster = rosterFileOf(projectRoot);
  if ("labels" in roster) return roster.labels;
  return seatLabelsIn(roster.path, read);
}

function rosterFileOf(projectRoot: string | undefined): SeatRosterSource {
  try {
    return { path: roleBriefPath("sessions.json", projectRoot).absolute };
  } catch (error) {
    const declaresNone = error instanceof ProjectDeclarationRefusalError && error.field === "roles" && error.message.includes("it is missing");
    return { labels: declaresNone ? [] : null };
  }
}

function seatLabelsIn(path: string, read: typeof readFileSync): string[] | null {
  try {
    const text = String(read(path, "utf8"));
    return liveSeatLabels(JSON.parse(text));
  } catch {
    return null;
  }
}

function liveSeatLabels(roster: RosterDocument): string[] | null {
  if (!Array.isArray(roster.live)) return null;
  return (roster.live as RosterEntry[])
    .filter((entry) => entry.spare !== true && entry.family === undefined)
    .map((entry) => entry.name)
    .filter((name): name is string => typeof name === "string" && SEAT_LABEL.test(name) && name !== SEAT_KEEPING_AUTO_MEMORY);
}
