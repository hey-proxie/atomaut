// @ts-check
/**
 * What the services outside the runs hold of the host (HEY-143): herdr's panes, the board itself, and shared services such as an MCP server, which one call can grow by gigabytes. PURE, but for what
 * {@link serviceWatch} remembers.
 *
 * A HEAVY SERVICE HOLDS A TOKEN, AS A RUN DOES. What a service uses now is already out of `MemAvailable`; one that has used {@link HEAVY_SERVICE_BYTES} or more within the last {@link SERVICE_WINDOW_MS} is also held
 * to have the rest of that most on its way back, and one CPU token. So a start does not take the memory a spike has just given back and will take again.
 */
import { present } from "../../lib/present.ts";
import type { ServiceSample } from "./sample.types.ts";
import type { BytesAt, ServiceLease, WatchSample } from "./services.types.ts";

export const SERVICE_WINDOW_MS = 10 * 60_000;
export const HEAVY_SERVICE_BYTES = 1024 ** 3;

/** A watch over the services: given each sample as it is read, it answers the sample with the most each service used within {@link SERVICE_WINDOW_MS}. A service that is gone is forgotten. */
export function serviceWatch(): WatchSample {
  let history: ReadonlyMap<string, readonly Readonly<BytesAt>[]> = new Map();
  return (sample) => {
    history = new Map(sample.services.map(({ service, bytes }) => {
      const recent = (history.get(service) ?? []).filter(({ at }) => sample.at - at < SERVICE_WINDOW_MS);
      return [service, [...recent, { at: sample.at, bytes }]];
    }));
    return { ...sample, services: sample.services.map((each) => ({ ...each, recentBytes: mostOf(present(history.get(each.service), "the readings of a sampled service")) })) };
  };
}

/** The most bytes of the `readings`. PURE. */
const mostOf = (readings: readonly Readonly<BytesAt>[]): number => Math.max(...readings.map(({ bytes }) => bytes));

/** The `services` that are heavy, the one that used the most first. PURE. */
export const heavyServices = (services: readonly ServiceSample[]): ServiceSample[] => services.filter(({ recentBytes }) => recentBytes >= HEAVY_SERVICE_BYTES).toSorted((a, b) => b.recentBytes - a.recentBytes);

/** The memory the heavy ones of `services` are held to take back, over what they use now. PURE. */
export const serviceMemory = (services: readonly ServiceSample[]): number => heavyServices(services).reduce((sum, { bytes, recentBytes }) => sum + recentBytes - bytes, 0);

/** The CPU tokens the `services` hold: one for each heavy one. PURE. */
export const serviceTokens = (services: readonly ServiceSample[]): number => heavyServices(services).length;

/** The `services` that no lease of `leases` is held by: a leased one's memory and token are its lease's (HEY-249). PURE. */
export function unleasedServices(leases: readonly Readonly<ServiceLease>[], services: readonly ServiceSample[]): ServiceSample[] {
  const leased = new Set(leases.map((lease) => lease.service));
  return services.filter((each) => !leased.has(each.service));
}
