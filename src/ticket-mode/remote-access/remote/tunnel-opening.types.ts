import type { Runner, Tunnel } from "../remote.types.ts";
import type { RemoteInfo } from "../remote-info-parsing.types.ts";
import type { Exit } from "../remote-process-runs.types.ts";

/** What opening one tunnel is given: the runner, the time it has to open, the tunnels still running, whether the service is closing, and the kept info. */
export type OpenOptions = Readonly<{ runner: Runner; upMs: number; live: Set<Tunnel>; closing: () => boolean; kept: RemoteInfo | undefined }>;

/** The exit a tunnel ended with, or null while it is still running. */
export type TunnelEnd = { exit: Exit | null };

/** What `awaitListening` is given: the runner, the socket, the info read, the terminal's local port, the tunnel, how it ended and the time it has to open. */
export type Awaiting = Readonly<{ runner: Runner; socketPath: string; info: RemoteInfo; terminalLocal: number | null; tunnel: Tunnel; ended: TunnelEnd; upMs: number }>;
