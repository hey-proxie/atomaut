// @ts-check
/**
 * Serves nothing and asks nothing of the machine: the board's page, the instance and the terminal service listen on their own loopback ports, and the terminal is the one the host file stores. Imports core's types only (ADR 0001).
 */
import type { Exposure, PortState, ServeResult } from "../../src/plugins/contracts/exposure.types.ts";

/** Why this exposure serves nothing: said by each caller that asks it to. */
export const LOOPBACK_ONLY = "local serves on loopback only";

/** A caller that asks this exposure to serve is refused with this sentence, which is how the events tunnel learns it needs an exposure that reaches the internet. */
const REFUSED: ServeResult = { status: 1, stdout: "", stderr: LOOPBACK_ONLY, refusal: LOOPBACK_ONLY };
const FREE: PortState = Object.freeze({ kind: "free", proxy: null, funnel: false });

const noAddresses = (): Pick<Exposure, "machineName" | "hosts" | "origins" | "terminal"> => ({
  machineName: () => Promise.resolve(null),
  hosts: () => [],
  origins: () => [],
  terminal: () => null,
});

/** The local exposure. */
export function createExposure(): Exposure {
  return {
    ...noAddresses(),
    serve: () => REFUSED,
    unserve: () => REFUSED,
    portState: () => FREE,
    ports: () => null,
    readiness: () => null,
    claim: () => null,
    served: () => [],
  };
}
