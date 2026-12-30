import type { Message } from "../index.types.ts";

/** A callback that is given each line of a socket's messages: the message, or null when the line is not JSON. */
export type OnLine = (message: Message | null) => void;
