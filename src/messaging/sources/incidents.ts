/** The incident source: each of the five kinds read and turned into events, each able to fail on its own. */
import type { IncidentContext, IncidentOptions } from "./incidents.types.ts";
import { ciPermissionEvents } from "./incidents/ci-permission.ts";
import { fleetDownEvents } from "./incidents/fleet-down.ts";
import { fleetDriftEvents } from "./incidents/fleet-drift.ts";
import { gateCrashEvents } from "./incidents/gate-crash.ts";
import { DEFAULT_INCIDENT_CONFIG } from "./incidents/thresholds.ts";
import { trunkRedEvents } from "./incidents/trunk-red.ts";
import { observe, requireReader, withMeaning } from "./stall.ts";
import type { Observation } from "./stall.types.ts";

/**
 * The five incident kinds, each independently able to fail to ask. The 30-minute hold-down is the core's, so this file supplies only `firstSeenAt`: the
 * moment the condition began, taken from what the read holds and never "now", because a source that stamped the time it looked would restart the hold-down on every tick.
 * Going green returns the same key with `resolved: true`, which is how the core sends its one "cleared". A reader that fails yields cannot-ask and no event, never a false clear.
 * @param options the clock, the config overrides, the log and the readers
 * @param options.now the current time in ms
 * @param options.config overrides for `DEFAULT_INCIDENT_CONFIG`
 * @param options.log receives the lines of a failed read
 * @param options.readers one reader per kind, each returning what it reads from GitHub, the fleet files or control's record
 * @param options.readers.readTrunkRuns returns the runs of `trunk.yml` on `main`
 * @param options.readers.readGateUnit returns the work-tick unit's reading
 * @param options.readers.readFleetState returns the fleet-watch state
 * @param options.readers.readCiRuns returns the completed runs of every workflow
 * @param options.readers.readFleetDrift returns the mirror of control's drift record
 * @param options.readers.readFixRow optional; returns the fix row for an event key, which the message's meaning is read from
 * @param options.readers.readEpisodeStart optional; returns when the chairman was first told about the open episode for a key, or null
 */
export async function observeIncidents(options: IncidentOptions): Promise<Observation> {
  const { now, config: overrides = {}, log = console.error, readers } = options;
  const context = { readers, now, log, config: { ...DEFAULT_INCIDENT_CONFIG, ...overrides } };
  const parts = await Promise.all([
    observeTrunkRed(context),
    observeGateCrash(context),
    observeFleetDown(context),
    observeCiPermission(context),
    observeFleetDrift(context),
  ]);
  return { events: parts.flatMap((part) => part.events), cannotAsk: parts.flatMap((part) => part.cannotAsk), notApplicable: parts.flatMap((part) => part.notApplicable ?? []) };
}

function observeTrunkRed({ readers, now, log }: IncidentContext): Promise<Observation> {
  return observe("incident:trunk-red", async () => withMeaning(trunkRedEvents(await requireReader(readers, "readTrunkRuns")(), now()), readers, { log, now: now() }), log);
}

function observeGateCrash({ readers, now, log, config }: IncidentContext): Promise<Observation> {
  return observe("incident:gate-crash", async () => withMeaning(gateCrashEvents(await requireReader(readers, "readGateUnit")(), now(), config), readers, { log, now: now() }), log);
}

function observeFleetDown({ readers, now, log, config }: IncidentContext): Promise<Observation> {
  return observe("incident:fleet-down", async () => withMeaning(fleetDownEvents(await requireReader(readers, "readFleetState")(), now(), config), readers, { log, now: now() }), log);
}

function observeCiPermission({ readers, now, log }: IncidentContext): Promise<Observation> {
  return observe("incident:ci-permission", async () => withMeaning(ciPermissionEvents(await requireReader(readers, "readCiRuns")(), now()), readers, { log, now: now() }), log);
}

function observeFleetDrift({ readers, now, log, config }: IncidentContext): Promise<Observation> {
  return observe("incident:fleet-drift", async () => withMeaning(fleetDriftEvents(await requireReader(readers, "readFleetDrift")(), now(), config), readers, { log, now: now() }), log);
}
