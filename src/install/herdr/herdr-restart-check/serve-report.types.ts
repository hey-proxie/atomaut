import type { ServedPorts } from "../../../plugins/contracts/exposure.types.ts";

/** What the host's exposure says to expect of `tailscale serve status`: the ports it serves on, none when it serves on loopback only, or why it could not be read. */
export type Expected = Readonly<{ ports: ServedPorts | null } | { unreadable: string }>;

/** What the report says of the serves: the text of `serve-status.txt`, and the serve line of the summary. */
export type ServeReport = Readonly<{ status: string; line: string }>;
