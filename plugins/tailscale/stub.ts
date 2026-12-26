// @ts-check
/**
 * No network, no daemon, and nothing of the machine is read.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import type { ServeRequest, TailscaleExec, TailscaleState } from "./stub.types.ts";
import type { ExecResult } from "../../src/plugins/manifest.types.ts";
/** Re-exported for tailnet-rows.test.ts, which is held by another agent and still imports the state from here. */
export type { TailscaleState } from "./stub.types.ts";

/** A tailnet with nothing set up yet, with the fields in `over` changed. */
export const freshState = (over: Partial<TailscaleState> = {}): TailscaleState => ({ name: "agents.tail1234.ts.net", ip: "100.64.0.7", backend: "Running", operator: true, web: {}, funnel: {}, calls: [], ...over });

const ok = (stdout = ""): ExecResult => ({ status: 0, stdout, stderr: "" });
const denied: ExecResult = { status: 1, stdout: "", stderr: "Access denied: serve config denied\nuse 'sudo tailscale set --operator=$USER' to change" };

/**
 * The value of `--flag=value` among `arguments_`, or undefined.
 * @param arguments_ the command's arguments
 * @param flag the flag's name, without the dashes
 */
const flagOf = (arguments_: readonly string[], flag: string): string | undefined => arguments_.find((argument) => argument.startsWith(`--${flag}=`))?.slice(flag.length + 3);

/**
 * A `tailscale` that is `exec`'s shape: `createTailscale(state)("tailscale", arguments_)`. A program that is not `tailscale` cannot start.
 * @param state the stand-in's state, changed by each command it runs
 */
export function createTailscale(state: TailscaleState): TailscaleExec {
  return (file, arguments_) => (file === "tailscale" ? runTailscale(state, arguments_) : { status: null, stdout: "", stderr: `${file}: not found` });
}

/**
 * Runs one `tailscale` command against `state`, changing it as Tailscale would.
 * @param state the stand-in's state, changed by the command
 * @param arguments_ the command and its arguments, as `tailscale` takes them
 */
export function runTailscale(state: TailscaleState, arguments_: readonly string[]): ExecResult {
  state.calls.push([...arguments_]);
  const [command, ...rest] = arguments_;
  if (command === "status") return ok(statusJson(state));
  if (command === "version") return ok("1.80.0\n");
  if (command !== "serve" && command !== "funnel") return { status: 1, stdout: "", stderr: `tailscale: unknown command ${command}` };
  if (rest[0] === "status") return ok(Object.keys(state.web).length === 0 ? "" : JSON.stringify({ TCP: {}, Web: state.web, AllowFunnel: state.funnel }));
  return changeServe(state, command, rest);
}

const statusJson = ({ backend, name, ip }: TailscaleState): string => JSON.stringify({ BackendState: backend, Self: name === null ? {} : { DNSName: `${name}.`, TailscaleIPs: [ip] } });

function changeServe(state: TailscaleState, command: "serve" | "funnel", rest: readonly string[]): ExecResult {
  if (state.backend !== "Running" || state.name === null) return { status: 1, stdout: "", stderr: "Tailscale is stopped." };
  if (!state.operator) return denied;
  const port = flagOf(rest, "https");
  if (port === undefined) return { status: 1, stdout: "", stderr: "serve: --https is required here" };
  const key = `${state.name}:${port}`;
  const path = flagOf(rest, "set-path") ?? "/";
  const config = new ServeConfig(state);
  if (rest.includes("off")) config.stop(key, path);
  else config.serve({ key, path, target: rest.at(-1) ?? "", funnel: command === "funnel" });
  return ok();
}

/** The serve config a stand-in holds (`web` and `funnel` of its state), changed as `tailscale serve` and `tailscale funnel` change Tailscale's. */
class ServeConfig {
  readonly #web: TailscaleState["web"];
  readonly #funnel: TailscaleState["funnel"];

  constructor({ web, funnel }: Pick<TailscaleState, "web" | "funnel">) {
    this.#web = web;
    this.#funnel = funnel;
  }

  /**
   * Serves `target` at `path` of the port `key` names, and opens that port to the internet when `funnel` is true.
   * @param served what to serve, and where
   * @param served.key the port the entry is on, as `name:port`
   * @param served.path the path served
   * @param served.target the address the path proxies to
   * @param served.funnel whether the port opens to the internet
   */
  serve({ key, path, target, funnel }: ServeRequest): void {
    const entry = (this.#web[key] ??= { Handlers: {} });
    entry.Handlers[path] = { Proxy: target };
    if (funnel) this.#funnel[key] = true;
  }

  /**
   * Stops serving `path` of the port `key` names; a port left with nothing served is dropped, and its Funnel with it.
   * @param key the port, as `name:port`
   * @param path the path to stop serving
   */
  stop(key: string, path: string): void {
    const entry = this.#web[key];
    if (entry === undefined) return;
    delete entry.Handlers[path];
    if (Object.keys(entry.Handlers).length > 0) return;
    delete this.#web[key];
    delete this.#funnel[key];
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) runStubCommand(process.argv.slice(2));

/**
 * Runs the one `tailscale` command `arguments_` give against the kept state, saves it, and prints and exits as the command did.
 * The state is the JSON file `TAILSCALE_STUB_STATE` names, created fresh when absent, and it is saved after every call, so the acceptance block's runs of this file as `tailscale` on PATH see what an earlier one served.
 * @param arguments_ the command's arguments, as `tailscale` takes them
 */
function runStubCommand(arguments_: string[]): void {
  const file = stateFileOrExit();
  const state: TailscaleState = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : freshState();
  const result = runTailscale(state, arguments_);
  writeFileSync(file, JSON.stringify(state, null, 2));
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  process.exitCode = result.status ?? 1;
}

/** The state file `TAILSCALE_STUB_STATE` names, or the process ends with the reason. */
function stateFileOrExit(): string {
  const file = process.env.TAILSCALE_STUB_STATE;
  if (file !== undefined) return file;
  process.stderr.write("tailscale-stub: TAILSCALE_STUB_STATE names the file its state is kept in\n");
  process.exit(2);
}
