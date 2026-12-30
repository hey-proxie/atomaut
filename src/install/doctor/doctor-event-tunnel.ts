// @ts-check
/**
 * The doctor's `event tunnel` row (HEY-340): why a tunnel the host file asks for is not installed, and what setting turns it on. It asks the rule the install asks (`templateRefusals`), so the two cannot disagree.
 */
import type { EventTunnelAsk, EventTunnelReading, EventTunnelSeams } from "./doctor-event-tunnel.types.ts";
import { ok } from "./rows/check-row.ts";
import type { Check } from "./rows/check-row.types.ts";

const TUNNEL_TEMPLATE = "event-tunnel.service.in";

/**
 * Why this host's tunnel is left out. The host-units module is imported only when asked: it resolves a project as it loads, which a ticket-only host does not have. Null when the host asks for no tunnel.
 * @param reading what to read in place of this machine's own
 * @param reading.host the host file read
 * @param reading.env where the instance's host file is read from
 * @param reading.exposureProvider what answers for the host's exposure
 */
export async function readEventTunnel({ host: given, env: environment = process.env, exposureProvider }: EventTunnelSeams = {}): Promise<EventTunnelReading | null> {
  const units = await import("../../host-units/shipped-unit-texts-and-declarations.ts");
  const { hostFileTold } = await import("../../host-units/shipped-unit-texts-and-declarations/installed-unit-text.ts");
  const { homeHostConfig, hostConfigPath } = await import("../../host/host-config.ts");
  const host = given ?? homeHostConfig();
  if (host.events?.tunnel !== "tailscale-funnel") return null;
  const refusal = units.templateRefusals(units.SHIPPED_DIR, { host, env: environment, exposureProvider, declaredKeys: new Set() })(TUNNEL_TEMPLATE);
  return { refusal, hostFile: hostFileTold(host, hostConfigPath({ env: environment })) };
}

/**
 * The row, when a tunnel that is asked for cannot work here: `ok`, since a host that serves on loopback is settled and nothing is broken. No row for a ticket-only host, or when the reading throws, which the
 * `host file` row and the place's already say why.
 * @param ask what the row is made from
 * @param ask.read the seam that reads it, absent in a test that gives none
 * @param ask.noProject whether this is a ticket-only host
 */
export async function eventTunnelRows({ read, noProject }: EventTunnelAsk): Promise<Check[]> {
  if (noProject || read === undefined) return [];
  const reading = await readingOrNull(read);
  if (reading === null || reading.refusal === null) return [];
  return [ok("event tunnel", `off: ${reading.refusal}, so nothing on the internet could reach it. To turn it on, set tickets.providers.exposure.provider to "tailscale" in ${reading.hostFile} (with no \`enabled: false\` on that block) and run \`atomaut update\``)];
}

/**
 * The tunnel reading, or null when the read throws.
 * @param read the seam that reads the tunnel
 */
async function readingOrNull(read: NonNullable<EventTunnelAsk["read"]>): Promise<EventTunnelReading | null> {
  try {
    return await read();
  } catch {
    return null;
  }
}
