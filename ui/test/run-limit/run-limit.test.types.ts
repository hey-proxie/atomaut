import type { Socket } from "node:net";

/** Takes one connection of a stand-in server, and the number of it. */
export type ConnectionTaker = (socket: Socket, count: number) => void;
