// @ts-check
/**
 * The doctor's `event tunnel` row (HEY-340): why a tunnel the host file asks for is not installed, and what setting turns it on. It asks the rule the install asks (`templateRefusals`), so the two cannot disagree.
 */
import { ok, type Check } from "./rows/check-row.ts";

const TUNNEL_TEMPLATE = "event-tunnel.service.in";

/** `refusal` is why the install leaves the tunnel out, or null; `hostFile` is the file whose exposure it reads. Null when the host asks for no tunnel. */
export type EventTunnelReading = Readonly<{ refusal: string | null; hostFile: string }> | null;

/** What {@link readEventTunnel} reads, when not this machine's own. */
type Reading = Readonly<{ host?: import("../../host/host-config.types.ts").HostConfig; env?: NodeJS.ProcessEnv; exposureProvider?: () => string | undefined }>;

/**
 * Why this host's tunnel is left out. The host-units module is imported only when asked: it resolves a project as it loads, which a ticket-only host does not have.
 * @param reading what to read in place of this machine's own
 * @param reading.host the host file read
 * @param reading.env where the instance's host file is read from
 * @param reading.exposureProvider what answers for the host's exposure
 */
export async function readEventTunnel({ host: given, env = process.env, exposureProvider }: Reading = {}): Promise<EventTunnelReading> {
  const units = await import("../../host-units/shipped-unit-texts-and-declarations.ts");
  const { homeHostConfig, hostConfigPath } = await import("../../host/host-config.ts");
  const host = given ?? homeHostConfig();
  if (host.events?.tunnel !== "tailscale-funnel") return null;
  const refusal = units.templateRefusals(units.SHIPPED_DIR, { host, env, exposureProvider, declaredKeys: new Set() })(TUNNEL_TEMPLATE);
  return { refusal, hostFile: units.hostFileTold(host, hostConfigPath({ env })) };
}

/**
 * The row, when a tunnel that is asked for cannot work here: `ok`, since a host that serves on loopback is settled and nothing is broken. No row for a ticket-only host, or when the reading throws, which the
 * `host file` row and the place's already say why.
 * @param ask what the row is made from
 * @param ask.read the seam that reads it, absent in a test that gives none
 * @param ask.noProject whether this is a ticket-only host
 */
export async function eventTunnelRows({ read, noProject }: Readonly<{ read: (() => Promise<EventTunnelReading>) | undefined; noProject: boolean }>): Promise<Check[]> {
  if (noProject || read === undefined) return [];
  const reading = await read().catch(() => null);
  if (reading === null || reading.refusal === null) return [];
  return [ok("event tunnel", `off: ${reading.refusal}, so nothing on the internet could reach it. To turn it on, set tickets.providers.exposure.provider to "tailscale" in ${reading.hostFile} (with no \`enabled: false\` on that block) and run \`atomaut update\``)];
}
