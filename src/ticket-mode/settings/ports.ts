/** The ports a machine listens on: the instance's and the page's loopback ports, and the tailnet ports an exposure serves on. */
import { resolveKnownProviders } from "../providers/providers.ts";
import type { BlockReport, Setting } from "../providers/setting-reads.types.ts";
import type { PortPair } from "./ports.types.ts";
import { TicketSettingsRefusalError } from "./settings-refusal.ts";
import { isObject, positiveInteger, settingOf } from "./value-readers.ts";

const HIGHEST_PORT = 65_535;
const SERVE_PORTS_SHAPE = "must be { \"ui\": <port>, \"terminal\": <port> }, each optional, each a port from 1 to 65535";

/** `tickets.uiPort`, read from a `tickets` block as the settings read it: the loopback port the page listens on, 4748 by default. */
export function uiPortOf(tickets: Record<string, unknown>): number {
  const uiPort = settingOf(resolveKnownProviders({ tickets }).blocks.exposure, "uiPort");
  return positiveInteger(uiPort.value, uiPort.at, 4748);
}

/**
 * The ports an exposure that serves on a network names for the page and the terminal (`tailnetPorts`, or the old `tickets.servePorts`): a setting is checked when the file holds
 * one, so a value no exposure could serve on is refused by name, at the key it was read from, even while the exposure is switched off. Any other key, a port that is not a port, and
 * two equal ports are each refused. The plugin that serves reads the same setting for the ports, and checks it again at start (`plugins/tailscale`).
 * @param setting the ports setting as the host file holds it
 * @param setting.value the ports the host file names, or none
 * @param setting.at the setting's name, for the refusal
 */
export function refuseUnservablePorts({ value, at }: Setting): Record<string, never> {
  if (value === undefined) return {};
  if (!isObject(value) || Object.keys(value).some((key) => key !== "ui" && key !== "terminal")) throw new TicketSettingsRefusalError(at, SERVE_PORTS_SHAPE);
  const ports = { ui: servePort(value.ui, `${at}.ui`, 9443), terminal: servePort(value.terminal, `${at}.terminal`, 9444) };
  if (ports.ui === ports.terminal) throw new TicketSettingsRefusalError(at, `ui and terminal must be different ports, and both are ${ports.ui}`);
  return {};
}

/**
 * A tailnet HTTPS port: a whole number from 1 to 65535.
 * @param value the setting as the host file holds it
 * @param field the setting's name, for the refusal
 * @param fallback the port used when the host file names none
 */
function servePort(value: unknown, field: string, fallback: number): number {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || (value as number) < 1 || (value as number) > HIGHEST_PORT) throw new TicketSettingsRefusalError(field, `must be a port from 1 to ${HIGHEST_PORT}, not ${JSON.stringify(value)}`);
  return value as number;
}

/**
 * The instance's loopback port and the page's, from the exposure block. REFUSES naming the field when either is not a port, or they are equal.
 * @param exposure the exposure block's report
 */
export function portsOf(exposure: BlockReport): PortPair {
  const port = settingOf(exposure, "port");
  const uiPort = settingOf(exposure, "uiPort");
  const portNumber = listenPortOf(port.value, port.at, 4747);
  const uiPortNumber = listenPortOf(uiPort.value, uiPort.at, 4748);
  if (uiPortNumber === portNumber) throw new TicketSettingsRefusalError(uiPort.at, `must differ from ${port.at}, which is ${portNumber} too`);
  return { port: portNumber, uiPort: uiPortNumber };
}

/** The port a daemon listens on, `value` or `fallback`. REFUSES, naming `field`, one past the last port there is: `listen` would throw on it at every start. */
function listenPortOf(value: unknown, field: string, fallback: number): number {
  const port = positiveInteger(value, field, fallback);
  if (port > HIGHEST_PORT) throw new TicketSettingsRefusalError(field, `must be a port from 1 to ${HIGHEST_PORT}, not ${port}`);
  return port;
}
