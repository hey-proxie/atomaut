/** A request the fake forward was sent: the socket of the tunnel it went through, its method and its path. */
export type SentRequest = { socket: string; method: string; path: string };

/** The address of a target that goes through a Unix socket. */
export type SocketTarget = { socket: string };
