import type { TunnelLogin } from "./render.types.ts";

/** The folders of the tunnel on one host: the folder its files are in, and the `.ssh` folder of its user. */
export interface TunnelPlace {
  dir: string;
  sshDir: string;
}

/** What the tunnel asks of the host: a command to run, a command's printed output, and a line to say. */
export interface TunnelSeams {
  run(command: string, arguments_: readonly string[]): void;
  /** What `command` printed when run with `arguments_`. It throws when the command fails. */
  output(command: string, arguments_: readonly string[]): string;
  say(line: string): void;
}

/** The files of the store's tunnel, proven to get in and not yet in place. */
export interface ReadyTunnel {
  files: Record<string, string>;
}

/** What the shipping host's line is made of: the folder of the release script, the key, the `.ssh` folder and the host key. */
export interface ShipperLines {
  dir: string;
  tunnelKey: string;
  /** This user's `.ssh` folder, whose `authorized_keys` is read and never written. */
  sshDir: string;
  /** Where this host's own ed25519 host key is. */
  hostKeyFile: string;
}

/** A key of the tunnel and the folder of its release script, with where its logins may come from. */
export interface KeyHolder {
  dir: string;
  key: string;
  /** Where a login with the key may come from, as `authorized_keys` words it. */
  from: string;
}

/** The store's side of the tunnel: its target, and the host key pinned for it, if one was given. */
export interface StoreTunnel {
  target: string;
  /** The shipper's host key as given, or `null` to use one this user already trusts. */
  hostKey: string | null;
}

/** The ports the store's ingest listens on, for the logs and the metrics. */
export type IngestPorts = { logs: number; metrics: number };

/** What the host needs to pin the store's key: the login, the folders, and the seams. */
export type PinSources = { login: TunnelLogin; place: TunnelPlace; seams: TunnelSeams };

/** The files and the folder a trial of the tunnel's files is made in. */
export type TrialFiles = { files: Record<string, string>; place: TunnelPlace; seams: TunnelSeams };
