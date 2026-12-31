/** module: the `exposure` provider block, and the old keys that stand for its settings */
import { TicketSettingsRefusalError } from "../../settings/settings-refusal.ts";
import { providerOf } from "../provider-naming.ts";
import type { Named } from "../provider-naming.types.ts";
import type { ExposureNamingInputs, OwnReader, ReadInputs, TailnetInputs } from "../providers.types.ts";
import { choose, defaultNamed, found, ownOf, reportOf, sourceOf } from "../setting-reads.ts";
import type { AliasRead, BlockReport, Found, Setting } from "../setting-reads.types.ts";

/**
 * The exposure block: where the board and the worker terminal are served. `tickets.serve` and the old keys beside it are read as its aliases.
 * @param options the inputs of the read
 * @param options.block the `exposure` block, as the file holds it
 * @param options.tickets the host file's tickets
 * @param options.read the old keys read so far, which this read adds to
 * @param options.catalog the registry the plugins are named in
 */
export function exposureOf({ block, tickets, read, catalog }: ReadInputs): BlockReport {
  const serve = serveOf(tickets);
  const named = exposureNamed({ given: providerOf("exposure", block, catalog), serve, read });
  const own = (name: string) => ownOf(block, "exposure", name);
  const settings: Record<string, Setting> = {
    port: choose({ own: own("port"), alias: found(tickets.port, "tickets.port"), newAt: "tickets.providers.exposure.port" }, read),
    uiPort: choose({ own: own("uiPort"), alias: found(tickets.uiPort, "tickets.uiPort"), newAt: "tickets.providers.exposure.uiPort" }, read),
    terminal: choose({ own: own("terminal"), alias: found(tickets.terminal, "tickets.terminal"), newAt: "tickets.providers.exposure.terminal" }, read),
    tailnetPorts: tailnetOf({ named, tickets, own, read }),
  };
  return reportOf(named, settings, sourceOf(block, read));
}

/**
 * The old `tickets.serve`, which must be `tailscale` or absent.
 * @param tickets the host file's tickets
 */
function serveOf(tickets: Record<string, unknown>): Found | undefined {
  const serve = found(tickets.serve, "tickets.serve");
  if (serve !== undefined && serve.value !== "tailscale") {
    throw new TicketSettingsRefusalError("tickets.serve", `must be "tailscale", or absent to serve the board on loopback only, not ${JSON.stringify(serve.value)}`);
  }
  return serve;
}

/**
 * The plugin the exposure block names: its own, or, with no block, the one `tickets.serve` stands for.
 * @param options the inputs of the naming
 * @param options.given the plugin the block names, or none when there is no block
 * @param options.serve the old `tickets.serve`, or none
 * @param options.read the old keys read so far, which this adds to
 */
function exposureNamed({ given, serve, read }: ExposureNamingInputs): Named {
  if (given === undefined) return namedWithoutBlock(serve, read);
  if (serve !== undefined && given.provider !== "tailscale") {
    throw new TicketSettingsRefusalError("tickets.serve", "is set, but tickets.providers.exposure names provider local: remove one of them");
  }
  if (serve !== undefined) read.push({ old: "tickets.serve", new: "tickets.providers.exposure.provider", stale: true });
  return given;
}

/**
 * The exposure's plugin when its block is absent: `tailscale` when `tickets.serve` is set, else the default.
 * @param serve the old `tickets.serve`, or none
 * @param read the old keys read so far, which this adds to
 */
function namedWithoutBlock(serve: Found | undefined, read: AliasRead[]): Named {
  if (serve === undefined) return defaultNamed("exposure");
  read.push({ old: "tickets.serve", new: "tickets.providers.exposure.provider", stale: false });
  return { provider: "tailscale", enabled: true };
}

/**
 * The exposure's `tailnetPorts`: read only with `tailscale`, and refused by name with another plugin when the block or `tickets.servePorts` sets it.
 * @param options the inputs of the setting
 * @param options.named the plugin the exposure names
 * @param options.tickets the host file's tickets
 * @param options.own reads a setting of the exposure block by name
 * @param options.read the old keys read so far, which this adds to
 */
function tailnetOf({ named, tickets, own, read }: TailnetInputs): Setting {
  if (named.provider !== "tailscale") return unnamedTailnetOf(own, tickets);
  return choose({ own: own("tailnetPorts"), alias: found(tickets.servePorts, "tickets.servePorts"), newAt: "tickets.providers.exposure.tailnetPorts" }, read);
}

/**
 * The exposure's `tailnetPorts` when no tailscale plugin is named: refused by name when the block or `tickets.servePorts` sets it.
 * @param own reads a setting of the exposure block by name
 * @param tickets the host file's tickets
 */
function unnamedTailnetOf(own: OwnReader, tickets: Record<string, unknown>): Setting {
  const tailnet = own("tailnetPorts");
  if (tailnet !== undefined) throw new TicketSettingsRefusalError(tailnet.at, "is read only with provider tailscale, which this block does not name");
  if (tickets.servePorts !== undefined) {
    throw new TicketSettingsRefusalError("tickets.servePorts", "is read only with a tailscale exposure, which is not named");
  }
  return { value: undefined, at: "tickets.providers.exposure.tailnetPorts" };
}
