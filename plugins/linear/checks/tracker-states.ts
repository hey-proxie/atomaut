/** The `tracker states` row: the planned and working states are states of the team, and the repair that creates them. */

import type { PluginDependencies } from "../../../src/plugins/manifest/dependencies.types.ts";
import type { PluginCheck, Repair } from "../../../src/plugins/manifest/doctor.types.ts";
import type { PluginSettings } from "../../../src/plugins/manifest/module.types.ts";
import type { Making, RepairedSetup, StatesJudgment, TrackerPreflight, WantedState } from "../checks.types.ts";
import { AGAIN_FIX, failed, messageOf, ok, textOf } from "./check-row.ts";
import { creating } from "./creating.ts";

const STATES_ROW = "tracker states";

/**
 * The working state and the planned state, as far as `settings` set them, are states of the team `tracker` files in. A missing one fails, and its repair, from `dependencies`, creates it.
 *
 * @param settings the tracker block's settings, as the host file holds them
 * @param dependencies the seams the repair is made with
 * @param tracker the tracker the states are read from
 */
export async function statesCheck(settings: PluginSettings, dependencies: PluginDependencies, tracker: TrackerPreflight): Promise<PluginCheck> {
  const wanted = wantedStates(settings);
  return wanted.length === 0 ? ok(STATES_ROW, "no planned or working state is set, so none is checked") : statesRow(wanted, dependencies, tracker);
}

/** The states the block's `settings` name, the planned one first; one the block leaves unset is not there, and one both settings name is there once. PURE. */
function wantedStates(settings: PluginSettings): WantedState[] {
  const named = ([["plannedState", "unstarted"], ["workingState", "started"]] as const).flatMap(([setting, type]) => {
    const name = textOf(settings[setting]);
    return name === null ? [] : { name, type };
  });
  return named.filter(({ name }, index) => named.findIndex((other) => other.name === name) === index);
}

/**
 * The row of the `wanted` states as `tracker` holds them, with its repair from `dependencies`; a tracker that cannot be asked leaves it unknown, which is not a pass.
 *
 * @param wanted the states the block names
 * @param dependencies the seams the repair is made with
 * @param tracker the tracker the states are read from
 */
async function statesRow(wanted: readonly WantedState[], dependencies: PluginDependencies, tracker: TrackerPreflight): Promise<PluginCheck> {
  try {
    return await readStates(wanted, dependencies, tracker);
  } catch (error) {
    return failed(STATES_ROW, `whether the team a ticket is filed in has ${stateWords(wanted)} is unknown: its states could not be read: ${messageOf(error)}`, AGAIN_FIX);
  }
}

/** The `wanted` states judged against those `tracker` lists, repaired with the deps' `repairs`. THROWS when it cannot be asked. */
async function readStates(wanted: readonly WantedState[], { repairs }: PluginDependencies, tracker: TrackerPreflight): Promise<PluginCheck> {
  const team = await tracker.filingTeam();
  const states = await tracker.setup.states(team);
  const held = states.map(({ name }) => name);
  return judgeStates({ team, held, wanted }, { repairs, setup: tracker.setup });
}

/** `the state "Planned" (unstarted)`, or `the states "Planned" (unstarted) and "In Progress" (started)`, of `states`. PURE. */
const stateWords = (states: readonly WantedState[]): string => `the ${states.length === 1 ? "state" : "states"} ${states.map(({ name, type }) => `"${name}" (${type})`).join(" and ")}`;

/** The row for the `wanted` states against those `held` by the `team`, with a repair made with `making`. */
function judgeStates({ team, held, wanted }: StatesJudgment, making: Making): PluginCheck {
  const missing = wanted.filter(({ name }) => !held.includes(name));
  if (missing.length === 0) return ok(STATES_ROW, `team ${team} has ${stateWords(wanted)}`);
  const row = failed(STATES_ROW, `team ${team} lacks ${stateWords(missing)}: its states are ${held.join(", ")}`,
    "run `atomaut doctor --fix`, which creates what is missing, or set tickets.providers.tracker.plannedState and workingState to states the team has");
  return making.repairs === undefined ? row : { ...row, repair: statesRepair(team, missing, { repairs: making.repairs, setup: making.setup }) };
}

/** The repair that creates the `missing` states in `team`, through `setup`, run by `repairs`. */
function statesRepair(team: string, missing: readonly WantedState[], { repairs, setup }: RepairedSetup): Repair {
  const creates = `${stateWords(missing)} in Linear team ${team}`;
  return creating(repairs, { creates }, async () => {
    for (const { name, type } of missing) await setup.createState(team, name, type);
    return `created ${creates}`;
  });
}
