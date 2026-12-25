import type { ServedPorts } from "../../src/plugins/contracts/exposure.types.ts";
import type { PluginDeps as PluginDependencies } from "../../src/plugins/manifest.ts";
import type { ProbeRequest } from "../../src/plugins/manifest.types.ts";
import type { PortState, ServeStatus } from "./tailnet.types.ts";

/** The loopback ports the served entries proxy to: the page's, and the terminal's. */
export type LocalPorts = { ui: number; terminal: number };

/** What the tailnet checks are given: the machine on the tailnet, the ports the settings name, its loopback ports, and what core gives. */
export type TailnetInput = {
  tailnet: { name: string; ip: string | null };
  ports: ServedPorts;
  local: LocalPorts;
  dependencies: PluginDependencies;
};

/** A port a served service is checked on: the service's name, the port, and the loopback port it proxies to. */
export type ServedPort = { service: string; port: number; local: number };

/** What the checks of one served port are given: the port, the machine on the tailnet, the served entries and what core gives. */
export type ServedChecksInput = {
  served: ServedPort;
  tailnet: { name: string; ip: string | null };
  entries: ServeStatus;
  dependencies: PluginDependencies;
};

/** What the entry check of one served port is given: the port, the machine's DNS name, the port's state and what core gives. */
export type EntryCheckInput = { served: ServedPort; name: string; state: PortState; dependencies: PluginDependencies };

/** What the answering check of one served port is given: the port, the machine's DNS name, the port's state, the status it answered with and what core gives. */
export type AnsweringCheckInput = { served: ServedPort; name: string; state: PortState; status: number | null; dependencies: PluginDependencies };

/** The checks of a test's fake tailnet: the dependencies it gives, and the probes it was asked. */
export type ProbedDependencies = { deps: PluginDependencies; probed: ProbeRequest[] };
