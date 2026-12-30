import type { TerminalForward } from "../remote.types.ts";

/** The sockets and ports a tunnel's ssh argv forwards. */
export type TunnelArgvOptions = Readonly<{ socket: string; remote: number; terminal: TerminalForward | null }>;
