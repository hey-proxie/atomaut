// @ts-check
/** module: what a read of the plugins page says beside the checks: the Claude plugins, the bases of the files a change may write, and why the host file is refused */
import type { ClaudePlugins } from "../../../plugins/health-report/attention.types.ts";
import type { Catalog } from "../../../plugins/manifest.types.ts";
import { resolveKnownProviders } from "../../providers/providers.ts";
import type { TicketSettings } from "../../settings/index.types.ts";
import { parseTicketSettings } from "../../settings/settings-parse.ts";
import { knownHostFile } from "../../settings/unknown-settings.ts";
import { baseOf } from "../../settings-view/settings-edit.ts";
import type { EditFile } from "../../settings-view/settings-edit.types.ts";
import { ticketFolder } from "../../ticket-source/ticket-paths.ts";
import { hostFactsOf, pluginName } from "../plugin-contract.ts";
import { pluginProblems } from "../plugins.ts";
import type { PluginProblems } from "../plugins.types.ts";
import type { BaseOptions } from "../plugins-api.types.ts";
import type { Page } from "./page-setup.ts";
import { messageOf } from "./page-setup.ts";

export function claudeOf(page: Page, text: string | null): ClaudePlugins {
  const current = settingsOfText(text, page.settings, page.catalog);
  return claudePluginsOf(pluginProblems({ wanted: current.plugins, folder: ticketFolder(current, "<ticket>"), host: hostFactsOf(current) }, page.seam.claude));
}

/**
 * The Claude plugins as the page draws them, from what `pluginProblems` found: each one's install, its fix sentence, the contract it declares and its contract rows.
 * @param problems what `pluginProblems` found
 * @param problems.states each Claude plugin's install state
 * @param problems.contracts the contract each plugin declares
 * @param problems.rows the contract rows of each plugin
 */
export function claudePluginsOf({ states, contracts, rows }: PluginProblems): ClaudePlugins {
  return {
    readable: states.readable,
    plugins: states.plugins.map(({ plugin, installs, loads, why }) => {
      const declared = contracts.find(({ entry }) => entry === plugin);
      return { entry: plugin, name: declared?.name ?? pluginName(plugin), loads, why, installs, contract: declared?.contract ?? null, rows: rows.filter((row) => row.plugin === plugin) };
    }),
  };
}

/**
 * What the host file says now of the keys the Claude plugins are checked against. A file that does not parse as a whole (for any key, not only the plugins') falls back to the settings the board
 * started with, so the list shown is then the one the board started with, not the file's.
 * @param text the host file's text, or null when it cannot be read
 * @param started the settings the board started with
 * @param catalog the catalog the host file is read against
 */
function settingsOfText(text: string | null, started: TicketSettings, catalog: Catalog): TicketSettings {
  try {
    return text === null ? started : parseTicketSettings(knownHostFile(JSON.parse(text), catalog).host, { home: undefined, machine: undefined, catalog });
  } catch {
    return started;
  }
}

/**
 * The bases of the files a change may write: the host file, and the project's declaration when this machine has one. The bases are the files as they were when the plugins were read, so a file that
 * changes after is refused by the next action, not passed on stale information.
 * @param options the host file, and the project's declaration when this machine has one
 */
export async function basesOf(options: BaseOptions): Promise<Partial<Record<EditFile, string>>> {
  const bases: Partial<Record<EditFile, string>> = {};
  for (const file of ["host.json", "project.json"] as const) {
    try {
      bases[file] = await baseOf(options, file);
    } catch {
      // A file that cannot be read has no base, and nothing is written to it.
    }
  }
  return bases;
}

/**
 * Why the reader refuses the host file, or null when it reads: the plugins are then shown as their defaults, and the page says so.
 * @param text the host file's text, or null when it cannot be read
 * @param catalog the catalog the host file is read against
 */
export function hostNote(text: string | null, catalog: Catalog): string | null {
  if (text === null) return "the host file cannot be read, so the plugins are shown as their defaults";
  return refusalOf(text, catalog);
}

function refusalOf(text: string, catalog: Catalog): string | null {
  try {
    resolveKnownProviders(JSON.parse(text), catalog);
    return null;
  } catch (error) {
    return `the host file is refused, so the plugins are shown as their defaults: ${messageOf(error)}`;
  }
}
