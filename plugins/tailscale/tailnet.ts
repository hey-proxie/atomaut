// @ts-check
/**
 * This file runs no process: what tailscale answers is passed in as text, and the plugin runs tailscale through `deps.exec` (`exposure.ts`), so a test never reaches a real one.
 */

export type TailscaleResult = Readonly<{ status: number | null; stdout: string; stderr: string; signal?: string | null; spawnError?: string }>;
export type TailscaleRun = (args: string[]) => TailscaleResult;

/** The tailnet name and address of this machine, read from `tailscale status --json`. */
export type Self = Readonly<{ running: boolean; state: string; name: string | null; ip: string | null }>;

/** A tailnet this board is served on: its MagicDNS name and the HTTPS port `tailscale serve` listens on. */
export type Tailnet = Readonly<{ name: string; port: number }>;

/** Whether a machine's MagicDNS name is held to letters, digits, dots and dashes: it goes into a `Host` list, a URL and a template. */
const NAME = /^[a-z0-9.-]+$/;

/** How long a name's read waits before it is asked again after a failure. */
const RETRY_MS = 10_000;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The name the board's `Host` may carry, read once from `tailscale status --json`; null when it cannot be read.
 * @param run the runner that calls tailscale with the arguments it is given
 */
export function readTailnetName(run: TailscaleRun): string | null {
  const result = run(statusArgv());
  if (result.status !== 0) return null;
  return parseStatus(result.stdout)?.name ?? null;
}

/**
 * `tailscale status --json`'s `Self`: its DNS name without the trailing dot, lower-cased; its first address; and whether it is Running. Null for text that is not JSON.
 * @param text the output of `tailscale status --json`
 */
export function parseStatus(text: string): Self | null {
  const parsed = jsonOrNull(text);
  if (!isObject(parsed)) return null;
  const state = typeof parsed.BackendState === "string" ? parsed.BackendState : "unknown";
  const self = isObject(parsed.Self) ? parsed.Self : {};
  const dns = typeof self.DNSName === "string" ? self.DNSName.replace(/\.$/, "").toLowerCase() : "";
  const ips = Array.isArray(self.TailscaleIPs) ? self.TailscaleIPs : [];
  return Object.freeze({ running: state === "Running", state, name: NAME.test(dns) ? dns : null, ip: typeof ips[0] === "string" ? ips[0] : null });
}

/** `text` parsed as JSON, or null for text that is not JSON. */
function jsonOrNull(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * A name read once it is read, and asked again no sooner than ten seconds after an attempt that found none. A `Host` the board does not know
 * costs no tailscale call past that, so a hostile page cannot make the board start a process per request.
 * @param read the function that reads the name
 * @param now the clock, in milliseconds, that spaces the attempts
 */
export function cachedTailnetName(read: () => Promise<string | null>, now: () => number = Date.now): () => Promise<string | null> {
  let name: string | null = null;
  let attempted = -Infinity;
  return async () => {
    if (name !== null) return name;
    if (now() - attempted < RETRY_MS) return null;
    attempted = now();
    name = await read();
    return name;
  };
}

/** The tailnet HTTPS ports the page and the terminal are served on when `tailnetPorts` names none. */
export const TAILNET_PORT_DEFAULTS = Object.freeze({ ui: 9443, terminal: 9444 });

/** How long one `tailscale` call may take. */
export const TAILSCALE_MS = 20_000;

export const statusArgv = (): string[] => ["status", "--json"];
export const serveStatusArgv = (): string[] => ["serve", "status", "--json"];

/**
 * A path under a port, as the caller names it (`/webhook`) and the `--set-path` flag takes it.
 * @param path the path, such as `/webhook`
 */
const pathFlag = (path: string): string => `--set-path=${path}`;

/**
 * Serves `http://127.0.0.1:<local>` on the tailnet's HTTPS `port`, in the background. With a `path` it serves that path only; with `funnel` it is `tailscale funnel`, open to the internet
 * (`--yes` because nobody is at the terminal to answer Funnel's first-time prompt). The board's own call names neither.
 * @param port the tailnet HTTPS port to serve on
 * @param local the loopback port the board serves
 * @param options the path and the funnel choice, both optional
 * @param options.path the path under the port to serve alone
 * @param options.funnel whether the serve is open to the internet
 */
export function serveArgv(port: number, local: number, { path, funnel = false }: Readonly<{ path?: string; funnel?: boolean }> = {}): string[] {
  const target = `http://127.0.0.1:${local}`;
  const place = path === undefined ? [] : [pathFlag(path)];
  return funnel ? ["funnel", "--bg", "--yes", `--https=${port}`, ...place, target] : ["serve", "--bg", `--https=${port}`, ...place, target];
}

/**
 * Removes the one entry on the tailnet's HTTPS `port` (or one `path` of it), and no other. It names no other port, and no command resets the whole serve config: the agents host serves other things (a Funnel on :443, a plain serve on :8443).
 * @param port the tailnet HTTPS port of the entry
 * @param options the path and the funnel choice, both optional
 * @param options.path the path under the port to remove alone
 * @param options.funnel whether the entry is a Funnel
 */
export function removeArgv(port: number, { path, funnel = false }: Readonly<{ path?: string; funnel?: boolean }> = {}): string[] {
  const place = path === undefined ? [] : [pathFlag(path)];
  return funnel ? ["funnel", "--yes", `--https=${port}`, ...place, "off"] : ["serve", `--https=${port}`, ...place, "off"];
}

/** The proxy target a served port of this board is given: the loopback service on `local`. */
export const proxyOf = (local: number) => `http://127.0.0.1:${local}`;

/** The serve config's entries, by `<name>:<port>`: the web handlers, and the ones Funnel is on for. */
export type ServeStatus = Readonly<{ web: Readonly<Record<string, unknown>>; funnel: Readonly<Record<string, unknown>> }>;

/**
 * `tailscale serve status --json`, or null for text that is not JSON. Empty output is an empty config. A field that is present but not an object is unknown, not empty, so the caller refuses it rather than reads it as free.
 * @param text the output of `tailscale serve status --json`
 */
export function parseServeStatus(text: string): ServeStatus | null {
  if (text.trim() === "") return { web: {}, funnel: {} };
  const parsed = jsonOrNull(text);
  if (!isObject(parsed)) return null;
  const web = parsed.Web ?? {};
  const funnel = parsed.AllowFunnel ?? {};
  if (!isObject(web) || !isObject(funnel)) return null;
  return Object.freeze({ web, funnel });
}

/**
 * What a tailnet port carries: nothing (`free`), this board's own entry for the loopback `local` (`ours`), or another entry (`foreign`, with the
 * proxy it names). `funnel` is whether Funnel is on for the port, which makes it public whatever else it serves.
 */
export type PortState = Readonly<{ kind: "free" | "ours" | "foreign"; proxy: string | null; funnel: boolean }>;

/**
 * The state of `port` on `name`'s tailnet, against the loopback service the board serves there on `local`. It reads what a port carries, so a caller can refuse a port that is public or taken. Funnel is on unless its flag is absent or exactly false, so a flag of some other value is read as on and a port is never taken for private by mistake.
 * @param status the serve config, as `parseServeStatus` reads it
 * @param name the tailnet's MagicDNS name
 * @param request the tailnet HTTPS port and the loopback port the board serves there
 * @param request.port the tailnet HTTPS port
 * @param request.local the loopback port the board serves there
 */
export function portState(status: ServeStatus, name: string, { port, local }: { port: number; local: number }): PortState {
  const key = `${name}:${port}`;
  const flag = status.funnel[key];
  const funnel = flag !== undefined && flag !== false;
  const entry = status.web[key];
  if (entry === undefined) return Object.freeze({ kind: "free", proxy: null, funnel });
  const handlers = handlersOf(entry);
  const root = proxyOfHandler(handlers["/"]);
  const ours = Object.keys(handlers).length === 1 && root === proxyOf(local);
  return Object.freeze({ kind: ours ? "ours" : "foreign", proxy: root, funnel });
}

/**
 * The proxy a handler forwards to, or null when it forwards nowhere this board names.
 * @param handler the serve handler to read
 */
function proxyOfHandler(handler: unknown): string | null {
  return isObject(handler) && typeof handler.Proxy === "string" ? handler.Proxy : null;
}

/**
 * The handlers of a serve entry, by their path.
 * @param entry the serve entry to read
 */
function handlersOf(entry: unknown): Record<string, unknown> {
  return isObject(entry) && isObject(entry.Handlers) ? entry.Handlers : {};
}

/**
 * What one `path` of a tailnet port carries, against the loopback service that should be behind it: nothing (`free`), a proxy to `local` (`ours`), or another handler (`foreign`). `funnel` is
 * whether Funnel is on for the PORT (Funnel is per host and port, not per path).
 * @param status the serve config, as `parseServeStatus` reads it
 * @param name the tailnet's MagicDNS name
 * @param request the tailnet HTTPS port, the loopback port the board serves there, and the path under the port
 * @param request.port the tailnet HTTPS port
 * @param request.local the loopback port the board serves there
 * @param request.path the path under the port
 */
export function pathState(status: ServeStatus, name: string, { port, local, path }: { port: number; local: number; path: string }): PortState {
  const key = `${name}:${port}`;
  const flag = status.funnel[key];
  const funnel = flag !== undefined && flag !== false;
  const handler = handlersOf(status.web[key])[path];
  if (handler === undefined) return Object.freeze({ kind: "free", proxy: null, funnel });
  const proxy = proxyOfHandler(handler);
  return Object.freeze({ kind: proxy?.replace(/\/$/, "") === proxyOf(local) ? "ours" : "foreign", proxy, funnel });
}

/**
 * The `Origin` values a write from the tailnet may carry: the `Host` values over https.
 * @param tailnet the tailnet the board is served on
 */
export const tailnetOrigins = (tailnet: Tailnet): string[] => tailnetHosts(tailnet).map((host) => `https://${host}`);

/**
 * The `Host` values the board answers to on the tailnet: `<name>:<port>`, and the bare name when the port is 443, since a browser leaves the
 * default port out of the `Host` it sends.
 * @param tailnet the tailnet the board is served on
 * @param tailnet.name its MagicDNS name
 * @param tailnet.port its HTTPS port
 */
export function tailnetHosts({ name, port }: Tailnet): string[] {
  return port === 443 ? [`${name}:443`, name] : [`${name}:${port}`];
}

/**
 * The web address of a run's terminal on the tailnet, with the placeholders the board fills per run.
 * @param tailnet the tailnet the board is served on
 * @param tailnet.name its MagicDNS name
 * @param tailnet.port its HTTPS port
 */
export const tailnetTerminal = ({ name, port }: Tailnet) => `https://${name}:${port}/?ws={workspace}&pane={pane}&view=terminal`;

/**
 * The fix when tailscale will not let this user change the serve config: make them its operator.
 * @param user the user to make the operator
 */
export const operatorFix = (user: string) => `sudo tailscale set --operator=${user}`;

/** The refusal when tailscale is not installed or cannot start. */
export const TAILSCALE_MISSING = "tailscale is not on PATH: install Tailscale, then run `tailscale up`";

/**
 * The refusal when this machine is not Running on the tailnet, or has no DNS name.
 * @param self the machine's status, as `parseStatus` reads it
 */
export const notRunning = (self: Self) => `Tailscale is not Running on this machine (BackendState ${self.state}): run \`sudo tailscale up\``;
export const noName = "Tailscale has no DNS name for this machine, so there is no name for the board to answer to: run `sudo tailscale up`, and turn MagicDNS on in the admin console";

/**
 * Whether there is no `tailscale` to run: the system found no such program. A call that a signal ended, that ran past its time limit or that was not permitted has no exit status either, and is not this.
 * @param result the result of the tailscale call
 */
export const isMissing = (result: TailscaleResult): boolean => result.status === null && !result.signal && /\bENOENT\b/.test(result.spawnError ?? result.stderr);

/**
 * Why a `tailscale` call failed, as a refusal the person can act on: the operator's fix when tailscale refuses the user (its "Access denied" or
 * operator wording), else its own first line unaltered, with the command that was run.
 * @param result the result of the tailscale call
 * @param args the arguments the call was made with
 * @param user the user the call ran as
 */
export function refused(result: TailscaleResult, args: string[], user: string): string {
  if (isMissing(result)) return TAILSCALE_MISSING;
  const command = `tailscale ${args.join(" ")}`;
  if (result.status === null) return unanswered(result, command);
  const text = (result.stderr || result.stdout).trim();
  if (/access denied/i.test(text)) return `\`${command}\` was refused for ${user}, who is not the operator of this machine's Tailscale: run \`${operatorFix(user)}\`, then start the service again`;
  return `\`${command}\` failed: ${text.split("\n")[0] || `exit ${result.status}`}`;
}

/**
 * Why a `tailscale` call with no exit status gave no answer: a signal ended it, or what the runner says of it.
 * @param result the result of the call
 * @param command the command, as it is quoted to a person
 */
function unanswered(result: TailscaleResult, command: string): string {
  const { signal, spawnError, stderr } = result;
  if (signal && spawnError === undefined) return `\`${command}\` was stopped by ${signal} before it answered`;
  return `\`${command}\` failed: ${(stderr || spawnError || "no answer").trim().split("\n")[0]}`;
}
