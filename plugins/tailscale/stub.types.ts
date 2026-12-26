import type { ExecResult } from "../../src/plugins/manifest.ts";

/** What the stub holds: the machine it pretends to be, whether it may change the serve config, and the serve config itself. */
export type TailscaleState = {
  name: string | null;
  ip: string;
  /** Tailscale's BackendState: `Running` serves, anything else does not. */
  backend: string;
  /** Whether the user is the operator: when false, a change is refused with Tailscale's "Access denied". */
  operator: boolean;
  web: Record<string, { Handlers: Record<string, { Proxy: string }> }>;
  funnel: Record<string, boolean>;
  /** Every command it was given, in order, so a test says what was run and what was not. */
  calls: string[][];
};

/** A `tailscale` stand-in as `exec` takes it: the program and its arguments, answered with an exit status and output. */
export type TailscaleExec = (file: string, arguments_: readonly string[]) => ExecResult;

/** The arguments of one `tailscale serve` entry: the key of the machine port, the path it serves, the address it proxies to and whether it opens to the internet. */
export type ServeRequest = { key: string; path: string; target: string; funnel: boolean };
