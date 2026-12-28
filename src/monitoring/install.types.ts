import type { ReadyTunnel } from "./tunnel.types.ts";

/** What one run of the installer is asked to do: its role, the tunnel it makes, the host keys it pins, and whether it only shows what it would do or uninstalls. */
export interface Options {
  role: "store" | "shipper";
  tunnelTo: string | null;
  /** The shipper's host key, to pin on the store. */
  hostKey: string | null;
  /** The store's tunnel key, to print the shipper's `authorized_keys` line for. */
  tunnelKey: string | null;
  dryRun: boolean;
  uninstall: boolean;
}

/** Where the installer puts its files: the data folder, the user's units and SSH folders, and this host's host key. */
export interface Place {
  /** Where the installed files and Vector's checkpoints live. */
  dir: string;
  unitDir: string;
  /** This user's `.ssh` folder. */
  sshDir: string;
  /** This host's own ed25519 host key. */
  hostKeyFile: string;
}

/** What the installer runs through, for a test to replace: its commands, its download, its checks and what it says. */
export interface Seams {
  run(command: string, arguments_: readonly string[]): void;
  /**
   * What `command` printed when run with `arguments_`. It throws when the command fails.
   * @param command the program that is run
   * @param arguments_ the arguments the command is run with
   */
  output(command: string, arguments_: readonly string[]): string;
  /** Puts the pinned Vector binary at `path`. */
  fetchVector(path: string): Promise<void>;
  /** Whether this user reads every unit's lines, not only its own. */
  readsWholeJournal(): boolean;
  /** Waits long enough for a service that cannot run to have stopped. */
  settle(): Promise<void>;
  /** Leaves in `directory` the Viewer token the board reads the alerts with. */
  viewerToken(directory: string): Promise<void>;
  /** Takes the projects' dashboards into the store installed in `place`, and throws for one it refuses. */
  takeDashboards(place: Place): void;
  /** What a scan of this host's journal found, as `scan.ts` words it. */
  scan(): Promise<string>;
  say(line: string): void;
  uid: number;
}

/** The keys given on the command line, before they are checked. */
export interface GivenKeys {
  role: Options["role"];
  tunnelTo: string | null;
  hostKey: string | undefined;
  tunnelKey: string | undefined;
}

/** What the checks of an install yield before anything of it is written: the store's tunnel, and the lines for a shipper. */
export interface Prepared {
  tunnel: ReadyTunnel | null;
  /** What the shipper's install says at its end. */
  lines: string[];
}

/** The release archive of Vector for one architecture: its target triple, and the SHA-256 its release lists. */
export type VectorArchive = { target: string; sha256: string };

/** A spawn function, as `execFileSync` is: it runs `file` with `arguments_` and the options. */
export type Spawner = (file: string, arguments_: string[], options: object) => unknown;

/** Downloads the bytes at a URL. */
export type Downloader = (url: string) => Promise<Buffer>;

/** What `putFiles` is given: the options of the run, the place it installs in, and the seams it runs through. */
export type PutFilesInput = { options: Options; place: Place; seams: Seams };

/** One service of the store's compose file, as the file words it. */
export interface Service {
  image: string;
  ports: string[];
  mem_limit: string;
  memswap_limit: string;
  command?: string[];
  environment?: Record<string, string>;
  logging: { driver: string };
}

/** The store's compose file, read as YAML: its services by name. */
export type ComposeFile = { services: Record<string, Service> };

/** The receiving config of the store, as far as the test reads it: the metrics door's path. */
export type ReceiveConfig = { sources: { received_metrics: { path: string } } };

/** The shipper's Vector configuration, as far as the test reads it: the journal source. */
export type VectorConfigShape = { sources: { journal: { current_boot_only: boolean } } };

/** One alerting rule of a Grafana rules file, with its query data. */
export interface Rule {
  uid: string;
  noDataState: string;
  data: { relativeTimeRange?: { from: number }; model: { expr?: string } }[];
}

/** A Grafana rules file: its groups and the rules in them. */
export type RuleFile = { groups: { rules: Rule[] }[] };

/** The rules a Grafana provisioning file deletes. */
export type RuleDeletions = { deleteRules?: { uid: string }[] };

/** A field override of a Grafana dashboard panel. */
export interface Override {
  matcher: { options: string };
  properties: { id: string; value: unknown }[];
}

/** The Grafana dashboard file, as far as the test reads it: its panels and their overrides. */
export type Dashboard = { panels: { title: string; fieldConfig: { overrides: Override[] } }[] };

/** A rendered Vector configuration, as far as a test reads how much each sink puts in one request. */
export type BatchedConfig = { sinks: Record<string, { batch?: Record<string, number> }> };
