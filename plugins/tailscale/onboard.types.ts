/** An entry this board held on the tailnet: the service, the tailnet port it was served on and the loopback port it proxied to. */
export type Held = Readonly<{ service: "ui" | "terminal"; port: number; local: number }>;

/** The entry that will not come off the tailnet, and the words saying why. */
export type RemovalRefusal = Readonly<{ entry: Held; why: string }>;

/** The loopback ports the board's page and the terminal listen on. */
export type LoopbackPorts = Readonly<{ ui: number; terminal: number }>;
