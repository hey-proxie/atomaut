import type { Action,Link, Tunnel } from "../remote.types.ts";
import type { createRemote } from "./remote-tunnel.ts";

/** Where one remote's tunnel is: not yet opened, opening, open, or down until a retry. */
export type State =
  | { kind: "idle" }
  | { kind: "connecting"; pending: Promise<Link> }
  | { kind: "up"; link: Link; tunnel: Tunnel }
  | { kind: "down"; reason: string; due: number; cancel: Action };

/** A remote whose tunnel is down, waiting for its retry. */
export type DownState = Extract<State, { kind: "down" }>;

/** One remote's tunnel, as `createRemote` makes it. */
export type Remote = ReturnType<typeof createRemote>;
