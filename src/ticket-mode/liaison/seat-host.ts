import { readFileSync } from "node:fs";
import { homedir } from "node:os";

import { MessagingConfigRefusalError } from "../../messaging/config/refusal.ts";
import { isMessagingOn } from "../../messaging/listen/listener-wanted.ts";
import { messageOf } from "../pool/pool-state.ts";
import type { ParsedHost } from "./index.types.ts";
import type { Wanted } from "./seat.types.ts";

/**
 * Whether the host file at `hostFile` asks for the seat: when messaging is on, by the switch the listener obeys ({@link isMessagingOn}). A host that sets no messaging, or switches it off, has not asked. A key its reader
 * refuses is off, and says why. A host file or project file that cannot be read is not read as off: the seat is left as it is. Read each time, never cached.
 */
export function wantedSeat(hostFile: string): Wanted {
  const host = readHost(hostFile);
  return host === null ? { kind: "unreadable" } : messagingWanted(host, hostFile);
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
 * What the messaging of `host`, already parsed from `hostFile`, asks for. The host file is read once for the whole decision: a file rewritten between two reads must not read as a refused key and close a live seat.
 * @param host the parsed host file
 * @param hostFile the host file's path, which a refusal names
 */
function messagingWanted(host: ParsedHost, hostFile: string): Wanted {
  try {
    return { kind: isMessagingOn(host, { hostPath: hostFile, home: homedir() }) ? "on" : "off" };
  } catch (error) {
    return error instanceof MessagingConfigRefusalError ? { kind: "refused", why: messageOf(error).split("\n", 1)[0] } : { kind: "unreadable" };
  }
}
