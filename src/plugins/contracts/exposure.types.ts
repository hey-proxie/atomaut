/** Types of exposure. */

/** The machine's name for the board and the port the board is served on under it. */
export type Address = Readonly<{ name: string; port: number }>;

/** What a command the plugin runs to serve a port answered: its exit status (null when it did not run), and its output. `refusal` is a sentence a person can act on, set when it failed. */
export type ServeResult = Readonly<{ status: number | null; stdout: string; stderr: string; refusal?: string }>;

/** A served port as the machine holds it: nothing on it (`free`), this board's proxy (`ours`), or another's (`foreign`), and whether it is open to the internet. */
export type PortState = Readonly<{ kind: "free" | "ours" | "foreign"; proxy: string | null; funnel: boolean }>;

/** The ports a plugin serves the board's page (`ui`) and the worker terminal (`terminal`) on, which differ. */
export type ServedPorts = Readonly<{ ui: number; terminal: number }>;

/** The service a port serves: the board's page, or the worker terminal. */
export type ServedService = keyof ServedPorts;

/**
 * What `serve`, `unserve` and `portState` may be asked about one path of a port: `path` is a path under the port (the root when absent), and `funnel` opens the entry to the internet.
 * `local` is the loopback port the caller's entry proxies to, which `unserve` checks before it removes anything.
 */
export type ServeOptions = Readonly<{ path?: string; funnel?: boolean; local?: number }>;

/** An exposure plugin. */
export interface Exposure {
  /** The name the board answers to on this machine, read once and cached; null when there is none (loopback only), or it cannot be read. */
  machineName(): Promise<string | null>;
  /** The `Host` values a request to the board may carry under `address`: none for a plugin that serves on loopback only. */
  hosts(address: Address): readonly string[];
  /** The `Origin` values a request to the board may carry under `address`: none for a plugin that serves on loopback only. */
  origins(address: Address): readonly string[];
  /** The address of a worker's live terminal under `address`, with `{workspace}` and `{pane}` left in it for the board to fill, or null when none is served. */
  terminal(address: Address): string | null;
  /**
   * Serve `local` (a loopback port) at `port`. A loopback-only plugin refuses it. With a `path` and `funnel` it serves that one path, open to the internet.
   * @param port the port the board's entry is served on
   * @param local the loopback port the entry proxies to
   * @param options the path of the entry and whether it is open to the internet, when given
   */
  serve(port: number, local: number, options?: ServeOptions): ServeResult;
  /**
   * Stop serving `port`, or one `path` of it. A plugin that serves may refuse unless the entry proxies to `options.local`, so a caller removes only its own entry.
   * @param port the port whose entry is removed
   * @param options the path to remove, when given, and the loopback port `local` the entry must proxy to
   */
  unserve(port: number, options?: ServeOptions): ServeResult;
  /**
   * What holds `port` (or one `path` of it) on this machine, for `local`'s proxy to compare with. THROWS, with a sentence, when the machine cannot say.
   * @param port the port to look up
   * @param local the loopback port the caller's entry proxies to
   * @param options the path to look up, when given
   */
  portState(port: number, local: number, options?: Pick<ServeOptions, "path">): PortState;
  /** The ports the board's page and the terminal are served on, or null when this plugin serves nothing (loopback only). */
  ports(): ServedPorts | null;
  /** Why this machine cannot serve now (the program is missing, not running, or has no name), as a sentence with its fix; null when it can. A loopback-only plugin has nothing to wait for. */
  readiness(): string | null;
  /** Why `port` cannot be taken for `service`'s `local` port (it is open to the internet, or another entry holds it), as a sentence with its fix; null when it is free or already this board's. */
  claim(port: number, local: number, service: ServedService): string | null;
  /** The `host:port` entries this machine serves over HTTPS now, in the order the machine lists them; none for a plugin that serves on loopback only. THROWS, with a sentence, when the machine cannot say. */
  served(): readonly string[];
}
