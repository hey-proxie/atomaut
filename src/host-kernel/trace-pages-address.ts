/**
 * Which of the exposure's served addresses leads to the trace pages. A host may serve other things on other ports, so the first address is not it.
 */
import type { Exposure } from "../plugins/contracts/exposure.types.ts";
import { TRACE_PAGES_PORT } from "../trace-publish-serve/trace-publish-serve-program.ts";

/**
 * The served address whose port proxies to the trace pages' server.
 * @param exposure what is served, and what each port carries
 */
export function tracePagesAddress(exposure: Pick<Exposure, "served" | "portState">): string {
  const address = exposure.served().find((served) => exposure.portState(portOf(served), TRACE_PAGES_PORT).kind === "ours");
  if (address === undefined) throw new Error(`no address the exposure serves leads to the trace pages on 127.0.0.1:${TRACE_PAGES_PORT}`);
  return address;
}

/**
 * The port of a served address, `<name>:<port>`.
 * @param address the address as the exposure names it
 */
const portOf = (address: string): number => Number(address.slice(address.lastIndexOf(":") + 1));
