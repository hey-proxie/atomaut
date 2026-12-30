// @ts-check
/**
 * What the services outside the runs hold of the host (HEY-143): herdr's panes, the board itself, and shared services such as an MCP server, which one call can grow by gigabytes. PURE, but for what
 * {@link serviceWatch} remembers.
 *
 * A HEAVY SERVICE HOLDS A TOKEN, AS A RUN DOES. What a service uses now is already out of `MemAvailable`; one that spikes again and again is also held to have part of its past peaks on its way back, and one CPU token.
 * So a start does not take the memory a spike has just given back and will take again.
 *
 * ONLY A REPEATED SPIKE IS HELD (HEY-553). A spike begins when a service holds {@link HEAVY_SERVICE_BYTES} or more over its base, the least it held since its last spike ended or since the watch began, and ends once it has
 * stayed {@link SPIKE_END_MS} under the midpoint of base and peak, or once {@link SPIKE_SETTLED_MS} have passed since it reached that peak, so that a service that settles high is not held for ever. While it lasts its peak is held. After one spike nothing is; after two or more that ended within {@link SPIKE_MEMORY_MS}, the second highest of their
 * peaks is, so one freak peak sets no level. A steady service is no spike.
 */
import { present } from "../../../lib/present.ts";
import type { ServiceSample } from "../sample.types.ts";
import type { HeldService, ServiceLease, ServiceTrack, WatchSample } from "./services.types.ts";

export const HEAVY_SERVICE_BYTES = 1024 ** 3;
export const SPIKE_END_MS = 60_000;
export const SPIKE_SETTLED_MS = 10 * 60_000;
export const SPIKE_MEMORY_MS = 60 * 60_000;

/** A watch over the services: given each sample as it is read, it answers the sample with the level each service is held to. A service that is gone is forgotten; one whose memory could not be read keeps its spikes, and what it last used is told in `unreadBytes`. */
export function serviceWatch(): WatchSample {
  let tracks: ReadonlyMap<string, ServiceTrack> = new Map();
  return (sample) => {
    const unread = (sample.unreadServices ?? []).flatMap((service): [string, ServiceTrack][] => (tracks.has(service) ? [[service, present(tracks.get(service), "the track of a service already seen")]] : []));
    const read = sample.services.map(({ service, bytes }): [string, ServiceTrack] => [service, { ...looked(tracks.get(service) ?? { base: bytes, bytes, open: null, spikes: [] }, sample.at, bytes), bytes }]);
    tracks = new Map([...unread, ...read]);
    const services = sample.services.map((each) => ({ ...each, recentBytes: levelOf(present(tracks.get(each.service), "the track of a sampled service"), each.bytes) }));
    return { ...sample, services, ...(unread.length > 0 && { unreadBytes: Object.fromEntries(unread.map(([service, track]) => [service, track.bytes])) }) };
  };
}

/** A track (its `base`, the `open` spike and the ended `spikes`) once the service has been seen to hold `bytes` at `at`. PURE. */
function looked({ base, open, spikes }: ServiceTrack, at: number, bytes: number): Omit<ServiceTrack, "bytes"> {
  const recent = spikes.filter(({ endedAt }) => at - endedAt < SPIKE_MEMORY_MS);
  if (open === null) {
    const least = Math.min(base, bytes);
    return { base: least, open: bytes - least >= HEAVY_SERVICE_BYTES ? { peak: bytes, peakAt: at, quietSince: null } : null, spikes: recent };
  }
  const { peak, peakAt } = bytes > open.peak ? { peak: bytes, peakAt: at } : open;
  const quietSince = bytes < (base + peak) / 2 ? (open.quietSince ?? at) : null;
  const isOver = (quietSince !== null && at - quietSince >= SPIKE_END_MS) || at - peakAt >= SPIKE_SETTLED_MS;
  return isOver ? { base: bytes, open: null, spikes: [...recent, { endedAt: at, peak }] } : { base, open: { peak, peakAt, quietSince }, spikes: recent };
}

/** The level a service with the `open` spike and the ended `spikes` that holds `bytes` is held to: never under what it holds. PURE. */
function levelOf({ open, spikes }: Pick<ServiceTrack, "open" | "spikes">, bytes: number): number {
  const repeated = spikes.map(({ peak }) => peak).toSorted((a, b) => b - a)[1] ?? 0;
  return Math.max(bytes, open?.peak ?? 0, repeated);
}

/** The `services` that are heavy, the one held to the most first. PURE. */
export const heavyServices = (services: readonly ServiceSample[]): ServiceSample[] => services.filter(({ recentBytes }) => recentBytes >= HEAVY_SERVICE_BYTES).toSorted((a, b) => b.recentBytes - a.recentBytes);

/** The memory the heavy ones of `services` are held to take back, over what they use now. PURE. */
export const serviceMemory = (services: readonly ServiceSample[]): number => heavyServices(services).reduce((sum, { bytes, recentBytes }) => sum + recentBytes - bytes, 0);

/** What is held for each of the `services` beyond what it uses, by its unit's name less `.service`, the most first; a service nothing is held for is left out. What a wait names and Grafana is sent. PURE. */
export const heldByService = (services: readonly ServiceSample[]): HeldService[] =>
  heavyServices(services).map(({ service, bytes, recentBytes }) => ({ name: service.replace(/\.service$/, ""), bytes: recentBytes - bytes })).filter(({ bytes }) => bytes > 0).toSorted((a, b) => b.bytes - a.bytes);

/** The CPU tokens the `services` hold: one for each heavy one. PURE. */
export const serviceTokens = (services: readonly ServiceSample[]): number => heavyServices(services).length;

/** The `services` that no lease of `leases` is held by: a leased one's memory and token are its lease's (HEY-249). PURE. */
export function unleasedServices(leases: readonly Readonly<ServiceLease>[], services: readonly ServiceSample[]): ServiceSample[] {
  const leased = new Set(leases.map((lease) => lease.service));
  return services.filter((each) => !leased.has(each.service));
}
