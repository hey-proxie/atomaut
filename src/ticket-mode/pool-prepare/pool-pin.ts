// @ts-check
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import { toolBinOf, toolVersionAt } from "../../install/tool-copy/tool-versions.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { PluginCopy, ToolPin } from "../queue/queue-pins.types.ts";
import type { PinRecord } from "./pool-pin.types.ts";

/**
 * The tool folder a hook command runs: `<root>/src/bin.ts`'s root, and the version that folder is (its name under `versions/`, else its package's).
 * A run's hooks name the version folder the instance runs from (`ctx.hook.bin`, which `server.ts` takes from its own real path, so an instance started through `<tool>/current` names `versions/<tag>`).
 * Recording that folder on the entry at each start and each round lets an update leave a live run's hooks on the copy it began with, and prune keep the folder while it is used. A brief's commands do not name it: see {@link toolCommandOf}.
 * @param context the pool context whose `hook.bin` is the path of the running tool's `src/bin.ts`
 */
export function toolPinOf(context: Pick<PoolContext, "hook">): ToolPin {
  const toolRoot = toolRootOf(context.hook.bin);
  const toolVersion = toolVersionAt(toolRoot);
  return { toolRoot, ...(toolVersion !== null && { toolVersion }) };
}

/**
 * How a brief tells a run to call the tool: `<node> <tool>/current/src/bin.ts`, or a checkout install's own `bin.ts`. Never a version folder, because a resumed conversation reuses the
 * command after the round that briefed it ends, when nothing holds that round's folder and an update removes it.
 * @param context the pool context whose `hook` names node and the running tool's `src/bin.ts`
 */
export function toolCommandOf(context: Pick<PoolContext, "hook">): string {
  return `${context.hook.node} ${toolBinOf(toolRootOf(context.hook.bin))}`;
}

const toolRootOf = (bin: string): string => dirname(dirname(bin));

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Where each of `wanted` plugins is installed for a session in `folder`, and at which commit, from Claude Code's install record. A plugin with no user or folder install whose files exist is left out, and a record
 * that cannot be read gives none: the pin is a note for `doctor`, never a reason to refuse a start.
 * @param wanted the names of the plugins to look for
 * @param folder the session's folder, which a project-scoped install must belong to
 * @param record the path of Claude Code's install record, by default the one in the user's home
 */
export function pluginCopiesOf(wanted: readonly string[], folder: string, record: string = join(homedir(), ".claude", "plugins", "installed_plugins.json")): PluginCopy[] {
  if (wanted.length === 0) return [];
  const plugins = readInstalledPlugins(record);
  if (!isObject(plugins)) return [];
  return wanted.flatMap((plugin) => installCopyOf(plugins, plugin, folder));
}

function readInstalledPlugins(record: string): unknown {
  try {
    return (JSON.parse(readFileSync(record, "utf8")) as PinRecord).plugins;
  } catch {
    return undefined;
  }
}

function installCopyOf(plugins: Record<string, unknown>, plugin: string, folder: string): PluginCopy[] {
  const installs = plugins[plugin];
  if (!Array.isArray(installs)) return [];
  const found = installs.filter(isObject).find((install) => (install.scope === "user" || install.projectPath === folder) && typeof install.installPath === "string" && existsSync(install.installPath));
  if (found === undefined) return [];
  return [{ plugin, path: String(found.installPath), commit: typeof found.gitCommitSha === "string" ? found.gitCommitSha : null }];
}
