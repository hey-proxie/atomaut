// @ts-check

import type { PluginDependencies } from "../../src/plugins/manifest/dependencies.types.ts";
import type { PluginCheck } from "../../src/plugins/manifest/doctor.types.ts";
import type { PluginSettings } from "../../src/plugins/manifest/module.types.ts";
import type { TrackerPreflight } from "./checks.types.ts";
import { failed, ok } from "./checks/check-row.ts";
import { epicCheck } from "./checks/dependency-epic.ts";
import { labelCheck } from "./checks/ticket-label.ts";
import { statesCheck } from "./checks/tracker-states.ts";
import type { KeySource } from "./index.types.ts";
import { describeSource, keySource, readLinearKey } from "./key.ts";
import { rowCalls } from "./linear.ts";
import { linearSetup } from "./setup.ts";

/**
 * The key is readable from where the block says, and a key file is readable by no one else. The key is read only to prove it is there, and is never printed.
 *
 * @param settings the tracker block's settings, as the host file holds them
 * @param dependencies the seams core gives the plugin: the file reader, exec and file modes
 */
export function keyCheck(settings: PluginSettings, dependencies: PluginDependencies): PluginCheck {
  const source = sourceOrFailure(settings);
  if ("ok" in source) return source;
  return unreadableKeyCheck(source, dependencies) ?? keyModeCheck(source, dependencies);
}

/** Where `settings` say the key is, or the failed row that says what is wrong with them. */
function sourceOrFailure(settings: PluginSettings): KeySource | PluginCheck {
  try {
    return keySource(settings.key);
  } catch (error) {
    return failed("tracker key", (error as Error).message, "fix tickets.providers.tracker.key");
  }
}

/**
 * The failed row of a key `dependencies` cannot read from `source`, or null when they can.
 *
 * @param source where the key is kept
 * @param dependencies the seams the key is read through
 */
function unreadableKeyCheck(source: KeySource, dependencies: PluginDependencies): PluginCheck | null {
  try {
    keyOf(source, dependencies);
    return null;
  } catch {
    return failed("tracker key", `nothing readable at ${describeSource(source)}`, "keychain" in source
      ? `security add-generic-password -a "$USER" -s ${source.keychain} -w`
      : `write your Linear personal API key to ${source.path} with mode 600, or run \`atomaut onboard\``);
  }
}

/**
 * The row of a readable key of `source`: it fails for a key file `dependencies` says others can read.
 *
 * @param source where the key is kept
 * @param dependencies the seams the key file's mode is read through
 */
function keyModeCheck(source: KeySource, dependencies: PluginDependencies): PluginCheck {
  const mode = "path" in source ? dependencies.mode(source.path) : null;
  if (mode !== null && (mode & 0o077) !== 0 && "path" in source) {
    return failed("tracker key", `${source.path} can be read by other users (mode ${(mode & 0o777).toString(8)})`, `chmod 600 ${source.path}`);
  }
  return ok("tracker key", `readable from ${describeSource(source)}`);
}

/** The key as the Keychain or the file gives it, through the deps' seams: `security` prints it on stdout, and a program that fails is a key that cannot be read, with its status carried so the refusal can tell a missing item from a locked Keychain (HEY-180).
 *
 * @param source where the key is kept, as the block names it
 * @param dependencies the exec and readFile the key is read through
 */
export function keyOf(source: KeySource, dependencies: Pick<PluginDependencies, "exec" | "readFile">): string {
  const security = (arguments_: string[]): string => {
    const result = dependencies.exec("security", arguments_);
    if (result.status !== 0) throw Object.assign(new Error(result.stderr), { status: result.status });
    return result.stdout;
  };
  return readLinearKey(source, security, dependencies.readFile);
}

/** `claude mcp list` connects to each server, so it is given a minute, as doctor always gave it. */
const MCP_LIST_MS = 60_000;

/**
 * Linear's MCP, which workers and planners read their tickets through, connected for Claude Code. It is read from `claude mcp list`, which connects to each server, so "connected" is a real answer.
 *
 * @param dependencies the exec that runs `claude`
 */
export function mcpCheck(dependencies: PluginDependencies): PluginCheck {
  const listed = mcpList(dependencies);
  if (listed === null) return failed("linear mcp", "`claude mcp list` could not run", "install Claude Code and put `claude` on PATH, then run `atomaut onboard`");
  const add = "run `atomaut onboard`, which registers it with the Linear key, or `claude mcp add --scope user --transport http linear https://mcp.linear.app/mcp --header \"Authorization: Bearer <key>\"`";
  const line = listed.split("\n").find((entry) => entry.startsWith("linear:"));
  if (line === undefined) return failed("linear mcp", "Claude Code has no `linear` MCP, so workers cannot read their tickets", add);
  return /Connected/.test(line) ? ok("linear mcp", line.trim())
    : failed("linear mcp", line.trim(), "`claude mcp get linear` says why; a key that changed is fixed by `claude mcp remove linear --scope user`, then `atomaut onboard`");
}

/**
 * What `claude mcp list` printed, or null when it could not run.
 *
 * @param dependencies the exec that runs `claude`
 */
function mcpList(dependencies: Pick<PluginDependencies, "exec">): string | null {
  const result = dependencies.exec("claude", ["mcp", "list"], { timeoutMs: MCP_LIST_MS });
  return result.status === 0 ? result.stdout : null;
}

/**
 * The rows about the tracker's team (HEY-8): the states the block's `settings` name are there, the ticket label is, and so is the epic of the board's own tickets, as `dependencies` name it. `tracker` is what
 * they are read from and repaired through, and its team is read once for all of them.
 *
 * @param settings the tracker block's settings, as the host file holds them
 * @param dependencies the seams core gives the plugin, and the epic it names
 * @param tracker what the rows are read from and repaired through
 */
export async function trackerRows(settings: PluginSettings, dependencies: PluginDependencies, tracker: TrackerPreflight = linearPreflight(settings, dependencies)): Promise<PluginCheck[]> {
  let team: Promise<string> | undefined;
  const asked: TrackerPreflight = { ...tracker, filingTeam: () => (team ??= tracker.filingTeam()) };
  return Promise.all([statesCheck(settings, dependencies, asked), labelCheck(settings, dependencies, asked), epicCheck(dependencies, asked)]);
}

/** How long a repair's write to Linear may take: a write cut short after Linear applied it is reported as failed though it was made, so it is given longer than a row's read. */
const WRITE_CALL_MS = 30_000;

/**
 * Linear's {@link TrackerPreflight} for the block `settings` through `dependencies`. The key is read when the first call is made, so a key that cannot be read fails the row that asked.
 *
 * @param settings the tracker block's settings, as the host file holds them
 * @param dependencies the seams the calls are made through
 */
function linearPreflight(settings: PluginSettings, dependencies: PluginDependencies): TrackerPreflight {
  let key: string | undefined;
  const callsCutAt = (cutMs?: number) => rowCalls({ key: (key ??= keyOf(keySource(settings.key), dependencies)), request: dependencies.freshFetch ?? dependencies.fetch, cutMs });
  const setup = linearSetup({ query: async (text, variables) => callsCutAt(text.startsWith("mutation") ? WRITE_CALL_MS : undefined).query(text, variables), create: async (creation) => callsCutAt(WRITE_CALL_MS).create(creation) }, dependencies.pick);
  return { setup, filingTeam: setup.filingTeam, readTicket: async (identifier) => callsCutAt().issue(identifier, "id") };
}
