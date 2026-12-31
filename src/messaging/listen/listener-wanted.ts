/**
 * WHETHER THIS MACHINE HAS ANYTHING FOR THE LISTENER TO LISTEN FOR (HEY-374), asked by the update, `onboard` and `atomaut plugin`, which load and unload the listener by it.
 * It must not load `project-config.ts`: that resolves the project as it loads, and this is asked on machines that have none.
 * @module
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { hasBareShape, hasTicketOnlyShape } from "../../ticket-mode/settings/ticket-only-shape.ts";
import { isObject } from "../../ticket-mode/settings-view/json-value.ts";
import { parseMessagingConfig, parseTicketHostMessaging } from "../config.ts";
import { PROJECT_FILE } from "../config/refusal.ts";
import type { HostWithPrimary, ListenerWanted, PrimaryFolders, TicketOnlyHost, WantedSite } from "./listener-wanted.types.ts";

/**
 * Whether messaging is set for the machine whose host file is `hostPath`: `tickets.messaging` on a ticket-only host, the primary project's `messaging` key on a project host, and `off` for a bare host file.
 * @param site the host file
 * @param site.hostPath the host file read
 * @param site.home the home that anchors secret paths
 * @param site.read reads a file's text
 */
export function listenerWanted({ hostPath, home, read = (path) => readFileSync(path, "utf8") }: WantedSite): ListenerWanted {
  try {
    return wantedBy({ hostPath, home, read });
  } catch (error) {
    void error;
    return "unknown";
  }
}

/** What the host file of `site` asks for. THROWS what the readers refuse. */
function wantedBy(site: Required<WantedSite>): ListenerWanted {
  const host: unknown = JSON.parse(site.read(site.hostPath));
  return !hasBareShape(host) && isMessagingOn(host, site) ? "on" : "off";
}

/**
 * THE ONE SWITCH OF CHAT: whether the parsed host file `host` has messaging on. The listener and the liaison both ask it, so a host has both or neither.
 * THROWS a `MessagingConfigRefusalError` for a key the readers refuse, and another error for a project file that cannot be read or a host file that names no primary project.
 * @param host the parsed host file
 * @param site where it was read from
 * @param site.hostPath the host file's path, which a refusal names
 * @param site.home the home that anchors secret paths
 * @param site.read reads a file's text
 */
export function isMessagingOn(host: unknown, { hostPath, home, read = (path) => readFileSync(path, "utf8") }: WantedSite): boolean {
  if (hasTicketOnlyShape(host)) {
    const tickets = (host as TicketOnlyHost).tickets;
    return Object.hasOwn(tickets, "messaging") && parseTicketHostMessaging(host, hostPath, home).enabled;
  }
  const { checkout, settings } = primaryFolders(host);
  const source = join(settings, PROJECT_FILE);
  return parseMessagingConfig(JSON.parse(read(source)), { home, source, root: checkout, settings }).enabled;
}

/** The checkout and settings folder of the primary project of `host`. THROWS when it names none. */
function primaryFolders(host: unknown): PrimaryFolders {
  const projects = isObject(host) && Array.isArray(host.projects) ? host.projects : [];
  const entry: unknown = projects.find((project: unknown) => isObject(project) && project.id === (host as HostWithPrimary).primary);
  if (!isObject(entry) || typeof entry.checkout !== "string") throw new Error("the host file names no primary project");
  return { checkout: entry.checkout, settings: typeof entry.settings === "string" ? entry.settings : entry.checkout };
}
