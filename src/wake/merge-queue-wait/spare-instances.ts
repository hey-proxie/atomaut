/**
 * The spare engineer roles: which the roster marks spare, which instances exist, whether a spare is ended this tick, and whether a finished cycle was clean.
 */
import { readFileSync } from "node:fs";
import { roleBriefPath } from "../../project/project-roles.ts";
import { familyMember } from "../../pulls/arm-pr.ts";
import { SESSION_PREFIX } from "../../project/project-vocabulary.ts";
import { WAKEABLE } from "../exit-and-limits.ts";
import type { SpareInstance } from "../exit-and-limits.types.ts";

/**
 * The engineer roles `sessions.json` MARKS spare, in file order: the only roles this file ever ends a process
 * for. READ, NOT TYPED, for #2279's reason -- a second copy of the list drifts -- and a ROLE fact rather than
 * an instance one, so `_rolesNotProcesses` stands. THE ADDRESSES IT NAMES ONLY (#2403): a family is not in this
 * list, its members are found among the running processes ({@link spareInstances}).
 *
 * @param [path] the roster file; a parameter so a test can hand it a fixture
 */
export function spareRoles(path: string | URL = roleBriefPath("sessions.json").absolute): string[] {
  return spareEntries(path).addresses;
}

/**
 * @param path the roster file.
 *
 * @returns the spare roles the file marks:
 *   the addresses it names, and the families it declares
 */
function spareEntries(path: string | URL): { addresses: string[]; families: { prefix: string; from: number; }[]; } {
  const { live } = (JSON.parse(readFileSync(path, "utf8")) as { live: { name: string, role: string, spare?: boolean, family?: { prefix: string, from: number } }[] });
  const spares = live.filter((s) => s.role === "engineer" && s.spare === true);
  return {
    addresses: spares.filter((s) => s.family === undefined).map((s) => s.name),
    families: spares.flatMap((s) => (s.family === undefined ? [] : [s.family])),
  };
}

/**
 * The spare instances that EXIST: the marked addresses that hold a process, and every process whose label is a
 * member of a marked family (#2403). What the teardown ends from -- a family has no list to walk, so the
 * agents are where its members are found.
 *
 *
 * @param agents the running processes whose labels are matched against the roster's marked families
 * @param [path] the roster file; a parameter so a test can hand it a fixture
 */
export function spareInstances(agents: { label: string; }[], path: string | URL = roleBriefPath("sessions.json").absolute): string[] {
  const { addresses, families } = spareEntries(path);
  const labels = agents.map((a) => a.label);
  return [...new Set([...addresses, ...labels.filter((label) => familyMember(label, families) !== null)])];
}

/**
 * Is this address a SPARE engineer role -- marked `spare` in the roster, by name or as a member of a marked family?
 * The one question the router's pool and `row-claim`'s second-row refusal both ask (#2407), answered from the FILE and
 * not from a process list, so it holds for an address that has no process yet. A standing engineer is not one.
 *
 *
 * @param label the address asked about
 * @param [path] the roster file; a parameter so a test can hand it a fixture
 */
export function isSpareRole(label: string, path: string | URL = roleBriefPath("sessions.json").absolute): boolean {
  const { addresses, families } = spareEntries(path);
  return addresses.includes(label) || familyMember(label, families) !== null;
}

/**
 * How long a spawned instance may sit idle without ever holding a row before the cycle counts as FAILED.
 * Generous on purpose: the instance's first turn is reading the order, the row and its own worktree, and an
 * idle reading inside it is not yet a defect.
 */
export const SPARE_CLAIM_BOUND_MS = 30 * 60 * 1000;

/**
 * Whether a present spare instance is ended this tick, and if not, why not.
 *
 * `held` IS WHAT IS HELD NOW AND `instance.rows` IS WHAT WAS EVER HELD, and the rule needs both: "holds no open
 * row" is true of an instance that has not claimed yet, which is in its FIRST TURN, so it alone would end
 * every spare the moment it was spawned. The rule is "has held a row, holds none now, and is idle".
 *
 * `idle` OR `done`, the two states `WAKEABLE` already names: herdr says `done` for a finished turn nobody has
 * looked at yet, and a spare parked there would otherwise never end. `working` is mid-turn, `blocked` is stopped
 * on a question whose text is the only record of it (`blockedSessions`), and `unknown` is not known to be
 * anything -- none of the three is ended.
 *
 * `paneless` (agent-org#1413, #1519) is herdr saying the seat's PANE is gone: no turn can be running in it, and its
 * status will read `unknown` for ever, so it is never "between turns". Its rows are the only account left, and it
 * ends exactly as an idle spare does -- holds no open row, has held one, and every row it held is read CLOSED
 * (`rowsClosed`). A row GitHub could not read is not closed, so it keeps the seat listed.
 *
 * AN INSTANCE THAT NEVER CLAIMS IS ENDED TOO, and RECORDED AS A FAILURE rather than silently: it holds a role's
 * address and does nothing with it. The verdict says `failed`; the caller writes the line.
 * @param given the seat's facts: its herdr status, the spare instance, the rows it holds now, and the clock.
 * @param given.status the seat's herdr status.
 * @param given.instance the spare instance, with the rows it ever held and when it was spawned.
 * @param given.held the numbers of the open rows it holds now.
 * @param given.now the current time, epoch ms.
 * @param given.claimBoundMs how long it may sit without claiming its first row.
 * @param given.paneless whether herdr says its pane is gone.
 * @param given.rowsClosed whether every row it held is read closed.
 */
export function spareDecision({ status, instance, held, now, claimBoundMs = SPARE_CLAIM_BOUND_MS, paneless = false, rowsClosed = false }: { status: string; instance: SpareInstance; held: number[]; now: number; claimBoundMs?: number; paneless?: boolean; rowsClosed?: boolean; }): { end: false; why: string; } | { end: true; failed?: string; } {
  if (paneless) return panelessDecision({ held, instance, rowsClosed });
  if (!WAKEABLE.includes(status)) return { end: false, why: `${status}: not between turns` };
  if (held.length > 0) return { end: false, why: `holds ${held.map((n) => `#${n}`).join(", ")}` };
  if (instance.rows.length > 0) return { end: true };
  const waited = now - instance.spawnedAt;
  if (waited < claimBoundMs) return { end: false, why: "has not claimed a row yet (first turn)" };
  return { end: true, failed: `never claimed a row in ${Math.round(waited / 60_000)} minutes` };
}

function panelessDecision({ held, instance, rowsClosed }: { held: number[]; instance: SpareInstance; rowsClosed: boolean; }): { end: false; why: string; } | { end: true; } {
  if (held.length > 0) return { end: false, why: `holds ${held.map((n) => `#${n}`).join(", ")}` };
  if (instance.rows.length === 0) return { end: false, why: "paneless, and it never held a row" };
  if (!rowsClosed) return { end: false, why: "paneless, and a row it held is not read CLOSED" };
  return { end: true };
}

export type SpareWorktree = { path: string, clean: boolean | "unknown", merge: "merged" | "not-merged" | "unknown" };

/**
 * Was this cycle CLEAN -- the one fact #1950's "20 consecutive clean spawn-and-teardown cycles" counts.
 *
 * PURE, and stricter than "it ended": every row the instance held is CLOSED (a row released or abandoned is a
 * cycle that left work behind), no open row still carries its `session:` label, and every worktree it made is
 * clean and merged, i.e. `worktrees:prune` may take it. Anything the reads could not establish is NOT clean --
 * a counter that rounds "could not tell" up to "clean" reaches 20 by not looking.
 *
 * NO WORKTREE FOUND IS CLEAN: nothing was left. It is the caller's job to look under the row's own name.
 *
 * An instance that ended holding more than one row is a failed cycle, so a leak resets the run (and lifts the drain) instead of quietly carrying on.
 * @param given the cycle's facts: the engineer role, the rows it held, the rows still labelled with it, and its worktrees.
 * @param given.role the engineer role.
 * @param given.rows the rows the instance held, with their state.
 * @param given.held the numbers of the rows still labelled with its session.
 * @param given.worktrees the worktrees it made.
 */
export function cycleVerdict({ role, rows, held, worktrees }: { role: string; rows: { number: number; state: string; }[]; held: number[]; worktrees: SpareWorktree[]; }): { clean: boolean; why: string; } {
  const problems = [...rowProblems(rows), ...heldProblems(role, held), ...worktrees.flatMap(treeProblems)];
  if (problems.length > 0) return { clean: false, why: problems.join("; ") };
  const rowsSaid = rows.map((r) => `#${r.number}`).join(", ") || "no row";
  return { clean: true,
    why: `${rowsSaid} closed; no open row carries session:${role}; ${worktrees.length > 0
      ? "worktree clean and merged" : "no worktree left"}` };
}

function rowProblems(rows: { number: number; state: string; }[]): string[] {
  const problems: string[] = [];
  if (rows.length > 1) problems.push(`held ${rows.length} rows (${rows.map((r) => `#${r.number}`).join(", ")}): one instance, one row (#2407)`);
  for (const row of rows) {
    if (row.state !== "CLOSED") problems.push(`#${row.number} is ${row.state.toLowerCase()}, not closed`);
  }
  return problems;
}

function heldProblems(role: string, held: number[]): string[] {
  return held.length > 0 ? [`${SESSION_PREFIX}${role} still labels ${held.map((n) => `#${n}`).join(", ")}`] : [];
}

function treeProblems(tree: SpareWorktree): string[] {
  if (tree.clean === "unknown" || tree.merge === "unknown") return [`${tree.path} could not be read`];
  if (tree.clean === false) return [`${tree.path} has uncommitted changes`];
  if (tree.merge !== "merged") return [`${tree.path} is not merged into origin/main`];
  return [];
}
