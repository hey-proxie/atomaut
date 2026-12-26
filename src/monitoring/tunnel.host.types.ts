/** The sshd a test runs for a shipper: its address and port, its host key, and the file of the keys it accepts. */
export interface Sshd {
  address: string;
  port: number;
  hostKey: string;
  authorizedKeys: string;
}

/** A shipper of a test world: its folder, its sshd, and the host key it has. */
export interface Shipper {
  /** Where its release script and session records are. */
  dir: string;
  sshd: Sshd;
  hostPublicKey: string;
}

/** The two ports of a tunnel: the logs and the metrics. */
export interface Ports {
  logs: number;
  metrics: number;
}

/** A test world: a store's tunnel folder, a shipper, the ports the store sends to, and the ports it receives on. */
export interface World {
  store: string;
  shipper: Shipper;
  ports: Ports;
  receive: Ports;
}

/** Stops a thing a test started. */
export type Cleanup = () => void;

/** The `authorized_keys` line of a key, for the folder of its release script and the ports. */
export type LineFor = (directory: string, key: string, ports: Ports) => string;

/** What a supervised tunnel said so far. */
export type Supervision = { log: () => string };

/** The number of the next line a sender will send. */
export type Sender = { next: () => number };

/** A check that holds, or does not, at the time it is asked. */
export type Holds = () => boolean;

/** The arguments of an `ssh` login with the tunnel's key, followed by the arguments of the command. */
export type LoginArguments = (...arguments_: string[]) => string[];

/** Changes one line of an older `authorized_keys` line, for a test that makes the old line. */
export type LineEdit = (line: string) => string;

/** What a process's record in the sessions folder says of it: its start time, or a number. */
export type RecordedAs = (pid: number) => string;
