import type { Socket } from "node:net";

/** The address a server listens on, once it has started: the port it was given. */
export type ListeningPort = { port: number };

/** What a stand-in server does with each connection. */
export type Serving = (socket: Socket) => void;
