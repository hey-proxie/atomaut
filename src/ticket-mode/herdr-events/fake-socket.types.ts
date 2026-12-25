import type { Socket } from "node:net";

/** A request a test's herdr takes on its socket: its method and its parameters, which may name the panes subscribed to. */
export type Asked = Readonly<{ method: string; params: { subscriptions?: { pane_id?: string }[] } }>;

/** A socket that subscribed to events, with the panes it asked for. */
export type Subscribed = { socket: Socket; panes: string[] };

/** The condition a wait is for, read again on each turn. */
export type IsReady = () => boolean;
