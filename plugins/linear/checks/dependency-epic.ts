/** The `dependency epic` row: the ticket the board's own tickets go under, and the repair that creates it. */

import type { TrackerSetup } from "../../../src/plugins/contracts/tracker/setup.types.ts";
import type { PluginDependencies } from "../../../src/plugins/manifest/dependencies.types.ts";
import type { PluginCheck, PluginRepairs, Repair } from "../../../src/plugins/manifest/doctor.types.ts";
import type { EpicOutcome, EpicRepairSeams, EpicSeams, HostEpicSetting, Making, RepairedSetup, TrackerPreflight } from "../checks.types.ts";
import { AGAIN_FIX, failed, messageOf, ok } from "./check-row.ts";
import { creating } from "./creating.ts";

const EPIC_ROW = "dependency epic";
const EPIC_SETTING = "tickets.dependencyEpic";

/** The epic a repair makes. It carries no label, so the board never picks it as work. */
const DEPENDENCY_EPIC = Object.freeze({
  title: "Dependency updates",
  description: `Dependency updates belong to this epic. Every ticket the board files of its own accord goes to this ticket's team. \`${EPIC_SETTING}\` in the host file names it.`,
});

/**
 * The epic of the board's own tickets, as `dependencies` name it: a warning while it is unset, and a failure when `tracker` has no such ticket. Either repair creates one and writes its key.
 *
 * @param dependencies the seams core gives the plugin, and the epic it names
 * @param tracker the tracker the epic is read from
 */
export function epicCheck(dependencies: PluginDependencies, tracker: TrackerPreflight): Promise<PluginCheck> {
  const epic = dependencies.dependencyEpic ?? null;
  const making = { repairs: dependencies.repairs, setup: tracker.setup };
  return epic === null ? unsetEpic(tracker, making) : namedEpic(epic, tracker, making);
}

/** The warning while no epic is set, with the repair made with `making` in the team `tracker` files in. */
async function unsetEpic(tracker: TrackerPreflight, making: Making): Promise<PluginCheck> {
  const row: PluginCheck = { ...ok(EPIC_ROW, `${EPIC_SETTING} is not set, so the board files no ticket of its own`), warning: true,
    fix: `run \`atomaut doctor --fix\`, which creates the epic, or set ${EPIC_SETTING} to a ticket's key` };
  return withEpicRepair(row, null, { tracker, making });
}

/** The row for the `epic` the host names, as `tracker` reads it. One that cannot be asked about says nothing about the epic, so nothing is offered, made with `making`, in its place. */
async function namedEpic(epic: string, tracker: TrackerPreflight, making: Making): Promise<PluginCheck> {
  try {
    return (await tracker.readTicket(epic)) === null ? await goneEpic(epic, tracker, making) : ok(EPIC_ROW, `${epic}, which the tracker has`);
  } catch (error) {
    return failed(EPIC_ROW, `whether the tracker has ${EPIC_SETTING} ${epic} is unknown: it could not be read: ${messageOf(error)}`, AGAIN_FIX);
  }
}

/** The failing row for an `epic` the tracker has no ticket for, with the repair made with `making` in the team `tracker` files in. */
async function goneEpic(epic: string, tracker: TrackerPreflight, making: Making): Promise<PluginCheck> {
  const row = failed(EPIC_ROW, `${EPIC_SETTING} is ${epic}, which the tracker has no ticket for, so the board files no ticket of its own`,
    `run \`atomaut doctor --fix\`, which creates an epic in its place, or set ${EPIC_SETTING} to a ticket the tracker has`);
  return withEpicRepair(row, epic, { tracker, making });
}

/** `row` with the repair that creates an epic in place of `held`, the key the setting holds now, in the team `tracker` files in, made with `making`; a run with no repairs gets the row alone. */
async function withEpicRepair(row: PluginCheck, held: string | null, { tracker, making }: EpicSeams): Promise<PluginCheck> {
  const { repairs, setup } = making;
  return repairs === undefined ? row : epicRepairedRow(row, held, { tracker, repairs, setup });
}

/** {@link withEpicRepair} where there are `repairs`: `row` with the repair that makes an epic in place of `held`, through `setup`, in the team `tracker` files in. Where that team cannot be read, no repair, and the row says why. */
async function epicRepairedRow(row: PluginCheck, held: string | null, { tracker, repairs, setup }: EpicRepairSeams): Promise<PluginCheck> {
  try {
    return { ...row, repair: epicRepair(await tracker.filingTeam(), held, { repairs, setup }) };
  } catch (error) {
    return { ...row, detail: `${row.detail}, and the team to make one in could not be read: ${messageOf(error)}` };
  }
}

/** The repair that creates the epic in `team`, through `setup`, or takes the one the team has, and writes its key with `repairs`, unless the setting no longer holds `held`. */
function epicRepair(team: string, held: string | null, { repairs, setup }: RepairedSetup): Repair {
  const creates = `the epic "${DEPENDENCY_EPIC.title}" in Linear team ${team}`;
  return creating(repairs, { creates, andThen: `, unless it has one, and write its key to ${EPIC_SETTING}` }, async () => {
    if (heldEpic(repairs) !== held) return `${EPIC_SETTING} changed since the row was read, so nothing was created`;
    const { key, did } = await epicOf(team, setup);
    return `${did}; ${writeEpicSetting(repairs, key)}`;
  });
}

/** The epic of `team` through `setup`: the open one it has, as another machine's repair leaves it, else a new one, and the words for which. */
async function epicOf(team: string, setup: TrackerSetup): Promise<EpicOutcome> {
  const found = await setup.findEpic(team, DEPENDENCY_EPIC.title);
  if (found !== null) return { key: found.key, did: `team ${team} has the epic "${DEPENDENCY_EPIC.title}" already, ${found.key}` };
  const { key } = await setup.createEpic(team, DEPENDENCY_EPIC);
  return { key, did: `created the epic ${key} in Linear team ${team}` };
}

/** What the host file, read through `repairs`, holds as the epic now, or null: read before an epic is made, so two runs of the repair do not make two. */
function heldEpic(repairs: PluginRepairs): unknown {
  let held: unknown = null;
  repairs.editHostFile((host) => {
    held = (host.tickets as HostEpicSetting | undefined)?.dependencyEpic ?? null;
    return [];
  });
  return held;
}

/** Writes `key` as the epic setting through `repairs` and says so. THROWS naming the key when it cannot, since the epic is there by then. */
function writeEpicSetting(repairs: PluginRepairs, key: string): string {
  try {
    const backup = repairs.editHostFile(() => [{ path: ["tickets", "dependencyEpic"], value: key }]);
    return `wrote ${EPIC_SETTING} as ${key}, and the old host file is kept at ${backup ?? "no backup"}`;
  } catch (error) {
    throw new Error(`the epic is ${key}, but ${EPIC_SETTING} could not be written (${messageOf(error)}): set it to ${key}`, { cause: error });
  }
}
