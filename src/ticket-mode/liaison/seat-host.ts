import { readFileSync } from "node:fs";
import { parseTicketHostMessaging } from "../../messaging/config.ts";
import { messageOf } from "../pool/pool-state.ts";
import { hasTicketOnlyShape } from "../settings/ticket-only-shape.ts";
import type { ParsedHost } from "./index.types.ts";
import type { Wanted } from "./seat.types.ts";

/**
 * Whether the host file at `hostFile` asks for the seat. Messaging is on when `tickets.messaging` is set and enabled; a host that sets none, or switches it off, has not asked. A key its reader refuses is off, and says
 * why. An unreadable host file is not read as off: the seat is left as it is. Read each time, never cached.
 */
export function wantedSeat(hostFile: string): Wanted {
  const host = readHost(hostFile);
  if (host === null) return { kind: "unreadable" };
  return hasTicketOnlyShape(host) ? messagingWanted(host, hostFile) : { kind: "project" };
}

/** The parsed host file at `hostFile`, or null when it cannot be read or parsed. */
export function readHost(hostFile: string): ParsedHost | null {
  try {
    return JSON.parse(readFileSync(hostFile, "utf8"));
  } catch {
    return null;
  }
}

/**
 * Whether the ticket-only host `host`, already parsed from `hostFile`, has messaging on. The file is read once for the whole decision: a file rewritten between two reads must not read as a refused key and close a live seat.
 * @param host the parsed host file
 * @param hostFile the host file's path, which a refusal names
 */
function messagingWanted(host: ParsedHost, hostFile: string): Wanted {
  try {
    return ({ kind: Object.hasOwn(host.tickets as object, "messaging") && parseTicketHostMessaging(host, hostFile).enabled ? "on" : "off" });
  } catch (error) {
    return { kind: "refused", why: messageOf(error).split("\n", 1)[0] };
  }
}
