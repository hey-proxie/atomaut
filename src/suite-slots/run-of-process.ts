/**
 * library: which run of the board a process belongs to, as its cgroup names it (HEY-506). A run's processes are in `agent-org-run-<id>-<time>.scope`, and its `budget run`
 * commands in scopes of the same first two parts, whatever their environment says.
 */
import type { RunIdentity } from "./run-of-process.types.ts";

const RUN_SCOPE = /\/(agent-org-run-[^-/]+)-[^/]*\.scope(?:\/|$)/m;
/** A ticket's run id, `HEY_505` for `HEY-505` (`runUnitName`). */
const TICKET_UNIT = /^agent-org-run-([A-Z][A-Z0-9]*)_(\d+)$/;
const TICKET_LABEL = /^ticket (\S+) · /;

/** The run unit that `cgroup`, the text of a `/proc/<pid>/cgroup`, names, or null for no run's. PURE. */
export const runUnitIn = (cgroup: string): string | null => RUN_SCOPE.exec(cgroup)?.[1] ?? null;

/** The ticket key the run unit `unit` is named after, or null for a unit of no ticket. PURE. */
export const ticketOfUnit = (unit: string | null): string | null => {
  const [, team, number] = TICKET_UNIT.exec(unit ?? "") ?? [];
  return team === undefined ? null : `${team}-${number}`;
};

/** Whether `one` and `other` are the same run: the same unit, or, where either has none, the same ticket in their labels. Two runs of no ticket are never the same. PURE. */
export function isSameRun(one: RunIdentity, other: RunIdentity): boolean {
  if (one.unit !== null && other.unit !== null) return one.unit === other.unit;
  const ticket = TICKET_LABEL.exec(one.label)?.[1];
  return ticket !== undefined && ticket === TICKET_LABEL.exec(other.label)?.[1];
}
