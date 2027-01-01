// @ts-check
/** What the open panes show: the run scope each shell is in, with its run's bare scope (HEY-676), or the unit its environment names when it is in none yet. */

import type { PoolContext } from "../../pool/pool-context.types.ts";
import { HERDR_CALL_MS } from "../../pool/pool-herdr.ts";
import { isPaneGone, shellOf } from "../cap-pane.ts";
import { unitNameOfCgroup } from "../commands-limit.ts";
import type { OpenPanes } from "../end-left-scopes.types.ts";
import { paneIdsOf } from "../herdr-answers.ts";
import { cgroupOf, RUN_UNIT_ENV } from "../scope.ts";
import type { ScopeSeams } from "../scope.types.ts";
import type { PaneShell } from "./open-panes.types.ts";
import { bareScopeName, nameOf } from "./scope-names.ts";

/**
 * Read every open pane's shell and its cgroup; a pane that closed since it was listed is not open. THROWS when the panes cannot be listed or an open one's shell cannot be read: the pass then stops nothing.
 * @param context the board
 * @param seams what the machine is read and called through
 */
export async function openPanes(context: PoolContext, seams: ScopeSeams): Promise<OpenPanes> {
  const listed = await context.herdrCall(["--session", context.settings.herdrSession, "pane", "list"], HERDR_CALL_MS);
  const shells: PaneShell[] = [];
  for (const pane of paneIdsOf(listed)) {
    try {
      shells.push(await paneShell(context, seams, pane));
    } catch (error) {
      shells.push(closedPane(error));
    }
  }
  return { scopes: new Set(shells.flatMap(({ scope }) => (scope === null ? [] : withBare(scope)))), unscopedUnits: new Set(shells.flatMap(({ units }) => units)) };
}

/** `scope` and, for a run's own, the name of its bare scope: what runs there is the pane's run too. PURE. */
const withBare = (scope: string): string[] => [scope, bareScopeName(scope)].filter((name) => name !== null);

/**
 * What a pane that closed after the listing shows, which is nothing. THROWS `error` when it says anything but that herdr has no such pane. PURE.
 * @param error what reading the pane's shell said
 */
function closedPane(error: unknown): PaneShell {
  if (!isPaneGone(error)) throw error;
  return { scope: null, units: [] };
}

/**
 * The shell of `pane` and where it is. THROWS when herdr names no shell for it or its cgroup cannot be read.
 * @param context the board
 * @param seams what the machine is read through
 * @param pane the pane herdr lists
 */
async function paneShell(context: PoolContext, seams: ScopeSeams, pane: string): Promise<PaneShell> {
  const shellPid = await shellOf(context, pane, seams.read);
  const cgroup = cgroupOf(seams, shellPid);
  if (cgroup === null) throw new Error(`the cgroup of pane ${pane}'s shell (${shellPid}) cannot be read`);
  const name = unitNameOfCgroup(cgroup);
  return nameOf(name) === null ? { scope: null, units: unitOfEnvironment(seams, shellPid) } : { scope: name, units: [] };
}

/** The unit the environment of the shell `pid`, read through `seams`, names, or none when it names none or cannot be read: a shell the board did not start has no such variable. */
function unitOfEnvironment(seams: ScopeSeams, pid: number): string[] {
  try {
    const entry = seams.read(`/proc/${pid}/environ`).split("\0").find((line) => line.startsWith(`${RUN_UNIT_ENV}=`));
    return entry === undefined ? [] : [entry.slice(RUN_UNIT_ENV.length + 1)];
  } catch {
    return [];
  }
}
