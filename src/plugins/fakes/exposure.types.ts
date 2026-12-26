// @ts-check
import type { ServedPorts, ServeOptions } from "../contracts/exposure.types.ts";

/** One served entry: the port and path it is served at, the loopback port it proxies to, and whether it is open to the internet. */
export type ServedEntry = Readonly<{ port: number; path: string; local: number; funnel: boolean }>;

/** The state a fake exposure keeps: its machine name, its ports, its served entries and the calls it has seen. */
export type FakeExposureState = { name: string | null; ports: ServedPorts; entries: Map<string, ServedEntry>; calls: string[] };

/** A request to serve one port: the fake, the port and the loopback port it proxies to. */
export type ServeRequest = ServeOptions & { fake: FakeExposureState; port: number; local: number };

/** A request to stop serving one port: the fake and the port. */
export type UnserveRequest = ServeOptions & { fake: FakeExposureState; port: number };

/** A request for the state of one port: the fake, the port and the loopback port it is asked about. */
export type PortRequest = Pick<ServeOptions, "path"> & { fake: FakeExposureState; port: number; local: number };

/** A request to claim one port for a service: the fake, the port, the loopback port and the service's name. */
export type ClaimRequest = { fake: FakeExposureState; port: number; local: number; service: string };

/** The options of `createFakeExposure`: the name the fake is served under (left out for none), and the ports it serves on. */
export type FakeExposureOptions = { name?: string; ports?: ServedPorts; };
