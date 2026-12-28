import type { HostConfig } from "../../host/host-config.ts";

/** `refusal` is why the install leaves the tunnel out, or null; `hostFile` is the file whose exposure it reads. Null when the host asks for no tunnel. */
export type EventTunnelReading = Readonly<{ refusal: string | null; hostFile: string }> | null;

/** What {@link readEventTunnel} reads, when not this machine's own. */
export type EventTunnelSeams = Readonly<{ host?: HostConfig; env?: NodeJS.ProcessEnv; exposureProvider?: () => string | undefined }>;

/** What the event-tunnel row is made from: the seam that reads the tunnel, or none in a test, and whether this is a ticket-only host. */
export type EventTunnelAsk = Readonly<{ read: (() => Promise<EventTunnelReading>) | undefined; noProject: boolean }>;

/** A tunnel case a test row is made from: the tunnel the host asks for, the exposure provider's answer, and whether the host has no project. */
export type TunnelCase = Readonly<{ tunnel?: "tailscale-funnel" | "none"; exposure?: string; noProject?: boolean }>;
