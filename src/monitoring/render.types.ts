/** The ports a collector listens on for the logs and the metrics it is sent. */
export interface Ports {
  logs: number;
  metrics: number;
}

/** The settings of the tunnel's script: the network it searches, the ports it opens, and the store's ports they are carried to. */
export interface TunnelScript {
  /** The first three numbers of the /24 to search for the shipping host; empty for the store's own. */
  network: string;
  /** The ports opened on the shipping host. */
  ports: Ports;
  /** The store's ports they are carried to. */
  receive: Ports;
}

/** The settings of the tunnel's login: the host, the user, the port, the alias and the key. */
export interface TunnelLogin {
  hostName: string;
  user: string;
  port: string;
  /** The name the pinned key is filed under. */
  alias: string;
  /** The path of the tunnel's private key. */
  key: string;
}

/** One unit that should run, with the window it must have run within. */
export interface ShouldRun {
  /** The unit's name after the project's prefix. */
  unit: string;
  /** How long it may go without a success: `26h`, `8d`. */
  within: string;
}

/** A provisioning file of Grafana's, as far as the installer reads it back: its groups of rules, and the rules it deletes. */
export type ProvisioningFile = { groups?: { rules: { uid: string }[] }[]; deleteRules?: { uid: string }[] };

/** Which ports the receiving store listens on, and which the shipping host sends to: each defaults to the installer's. */
export type ReceiveConfigOptions = Readonly<{ ports?: Ports; receive?: Ports }>;

/** A collector as its unit is rendered: its folder, and whether it has the door for a shipping host. */
export type Collector = Readonly<{ directory: string; isReceiving: boolean }>;
