// @ts-check
/** What `atomaut process` was asked (HEY-261). PURE. */
import { TMPDIR_ENV } from "../../test-host/session-temporary.ts";
import { PROCESS_NAME } from "./record.ts";
import type { StartRequest } from "./request.types.ts";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const UNIT_MS: Readonly<Record<string, number>> = { m: MINUTE_MS, h: HOUR_MS };
const MAX_LIMIT_MS = 24 * HOUR_MS;
const MAX_PORT = 65_535;
const DEFAULT_LOG_LINES = 100;

/** The variables a ticket process is never given: with the first it could act as its run, and the second names a folder that goes with the run. */
const REFUSED_ENV: readonly string[] = ["ATOMAUT_TICKET", TMPDIR_ENV];

/**
 * What the host's `gh` wrapper reads to choose the account, the App and the `decided-by` line of a call (HEY-711). They go together: `GH_CONFIG_DIR` without `HERDR_WORKSPACE_ID` reads as the scheduler, whose App and allowance are the
 * board's, and without the socket herdr asks its default session for the workspace's label.
 */
const GH_ROUTING_ENV: readonly string[] = ["GH_CONFIG_DIR", "ATOMAUT_GH_ROLE", "HERDR_WORKSPACE_ID", "HERDR_SOCKET_PATH"];

/** The variables of the caller's shell every ticket process is given, besides the ones it names. */
export const PASSED_ENV: readonly string[] = ["PATH", "HOME", "LANG", "XDG_RUNTIME_DIR", ...GH_ROUTING_ENV];

/** The arguments before a `--`, which are the command's own, of `argv`. */
export const ownArguments = (argv: readonly string[]): readonly string[] => (argv.includes("--") ? argv.slice(0, argv.indexOf("--")) : argv);

/**
 * Every value of the flag `--name=` among `args`, for the `name` given.
 * @param commandArguments the arguments after the verb
 */
const valuesOf = (commandArguments: readonly string[], name: string): string[] => commandArguments.filter((each) => each.startsWith(`--${name}=`)).map((each) => each.slice(`--${name}=`.length));

/**
 * The value of the flag `--name=` among `args`, for the `name` given, or null.
 * @param commandArguments the arguments after the verb
 */
export const valueOf = (commandArguments: readonly string[], name: string): string | null => valuesOf(commandArguments, name)[0] ?? null;

/** What `argv`, after the verb, asks to start, or why it asks for nothing that can be started. */
export function startRequestOf(argv: readonly string[]): StartRequest | string {
  const commandArguments = ownArguments(argv);
  const command = argv.slice(commandArguments.length + 1);
  const name = valueOf(commandArguments, "name") ?? "";
  const limit = valueOf(commandArguments, "limit") ?? "";
  const request = { name, limit, limitMs: limitOf(limit), dir: valueOf(commandArguments, "dir") ?? ".", ports: valuesOf(commandArguments, "port").map(Number), health: valueOf(commandArguments, "health"), env: valuesOf(commandArguments, "env"), command };
  return problemOf(request) ?? request;
}

/** `text` (`30m`, `6h`) in milliseconds; NaN when it is no such time. */
function limitOf(text: string): number {
  const found = /^(\d+)([mh])$/.exec(text);
  return found === null ? NaN : Number(found[1]) * UNIT_MS[found[2]];
}

/** Why a request for `name`, `limitMs`, `ports`, `health`, `env` and `command` cannot be started, or null. */
function problemOf({ name, limitMs, ports, health, env, command }: StartRequest): string | null {
  const checks: readonly (readonly [boolean, string])[] = [
    [PROCESS_NAME.test(name), "--name is needed: up to 31 lowercase letters, digits and dashes, a letter or digit first"],
    [limitMs >= MINUTE_MS && limitMs <= MAX_LIMIT_MS, "--limit is needed: how long the process may live, from 1m to 24h, such as 30m or 6h"],
    [ports.every((port) => Number.isSafeInteger(port) && port >= 1 && port <= MAX_PORT), `--port must be a port number, 1 to ${MAX_PORT}`],
    [health === null || isLocalHttp(health), "--health must be an http:// address on 127.0.0.1 or localhost"],
    [env.every((each) => /^[A-Za-z_]\w*$/.test(each)), "--env takes a variable's name, and its value is read from your shell"],
    [env.every((each) => !REFUSED_ENV.includes(each)), `--env may not name ${REFUSED_ENV.join(" or ")}: they are the run's own`],
    [command.length > 0, "a command is needed after --"],
  ];
  return checks.find(([passes]) => !passes)?.[1] ?? null;
}

/** Whether `address` is an `http:` one of this machine. */
function isLocalHttp(address: string): boolean {
  const url = URL.canParse(address) ? new URL(address) : null;
  return url?.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname);
}

/**
 * How many lines `args` asks of a log with `--lines=`, or null when it is no whole number.
 * @param commandArguments the arguments after the verb
 */
export function linesOf(commandArguments: readonly string[]): number | null {
  const asked = valueOf(commandArguments, "lines");
  if (asked === null) return DEFAULT_LOG_LINES;
  return /^[1-9]\d*$/.test(asked) ? Number(asked) : null;
}
