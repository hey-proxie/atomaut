/** What one `tailscale` call answered: its exit status, or null when it did not start, and its output. */
export type TailscaleResult = Readonly<{ status: number | null; stdout: string; stderr: string; signal?: string | null; spawnError?: string }>;

/** Runs one `tailscale` call with its arguments and says what it answered. */
export type TailscaleRun = (arguments_: string[]) => TailscaleResult;

/** The tailnet name and address of this machine, read from `tailscale status --json`. */
export type Self = Readonly<{ running: boolean; state: string; name: string | null; ip: string | null }>;

/** A tailnet this board is served on: its MagicDNS name and the HTTPS port `tailscale serve` listens on. */
export type Tailnet = Readonly<{ name: string; port: number }>;

/** The serve config's entries, by `<name>:<port>`: the web handlers, and the ones Funnel is on for. */
export type ServeStatus = Readonly<{ web: Readonly<Record<string, unknown>>; funnel: Readonly<Record<string, unknown>> }>;

/** What a tailnet port carries: nothing (`free`), this board's own entry for its loopback port (`ours`), or another entry (`foreign`), with the proxy it names and whether Funnel is on. */
export type PortState = Readonly<{ kind: "free" | "ours" | "foreign"; proxy: string | null; funnel: boolean }>;

/** Reads the tailnet's MagicDNS name, or null when there is none. */
export type TailnetNameRead = () => Promise<string | null>;

/** A clock, in milliseconds since the epoch. */
export type Clock = () => number;

/** Where a serve entry sits: the path under its port, when it has one, and whether Funnel is on for it. */
export type ServePlace = Readonly<{ path?: string; funnel?: boolean }>;

/** A tailnet HTTPS port and the loopback port the board serves there. */
export type TailnetPort = { port: number; local: number };

/** A tailnet HTTPS port, its loopback port, and the path under it. */
export type TailnetPortPath = TailnetPort & { path: string };
