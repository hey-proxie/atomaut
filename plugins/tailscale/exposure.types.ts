import type { PortState, ServedPorts } from "../../src/plugins/contracts/exposure.types.ts";
import type { ServeStatus, TailscaleRun } from "./tailnet.types.ts";

/** How `tailscale` is run, and whose it is. */
export type Cli = Readonly<{ run: TailscaleRun; user: string }>;

/** This machine's tailnet name, or why it cannot be had. */
export type SelfName = { name: string } | { why: string };

/** `ask` runs `tailscale status` again; `kept` answers from the name an earlier ask found. */
export type Names = Readonly<{ ask: () => SelfName; kept: () => SelfName }>;

/** What a port, or one path of it, carries. */
export type StateOf = (port: number, local: number, path: string | undefined) => PortState;

/** The serve config `tailscale serve status` printed, or why it could not be read. */
export type ServeConfigRead = { config: ServeStatus } | { why: string };

/** What the reads of the exposure are given: the `tailscale` run, the names, what a port carries, and the ports the settings name. */
export type ReadsInput = Readonly<{ cli: Cli; names: Names; stateOf: StateOf; ports: ServedPorts }>;

/** The reader of a port's state, which throws when it cannot say what the port carries. */
export type PortReader = () => PortState;
