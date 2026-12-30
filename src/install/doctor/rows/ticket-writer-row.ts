// @ts-check
/**
 * CHECK THE TICKET WRITER (A11-94).
 */

import type { Repair } from "../../../plugins/manifest/doctor.types.ts";
import { trackerWritingOf } from "../../../plugins/registry.ts";
import { hostFactsOf, isSkillProvided, notProvidedWhy, skillRefs } from "../../../ticket-mode/plugin-settings/plugin-contract.ts";
import type { PluginProblems } from "../../../ticket-mode/plugin-settings/plugins.types.ts";
import type { TicketSettings } from "../../../ticket-mode/settings/index.types.ts";
import type { Edit } from "../../../ticket-mode/settings-view/json-edit.types.ts";
import type { DoctorDependencies } from "../doctor-dependencies.types.ts";
import { guardedRepair } from "../doctor-repair/repair-makers.ts";
import { failed, ok, withRepair } from "./check-row.ts";
import type { Check } from "./check-row.types.ts";
import { fixOf } from "./claude-plugin-rows.ts";
import { isRecord, namedBlock } from "./host-file-rows.ts";
import type { ConnectorList, NamedWriter } from "./ticket-writer-row.types.ts";

const escapeRegExp = (text: string): string => text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

/**
 * The ticket writer. Always informational when `tickets.writer` is absent, which hides New ticket on the board. When it is named, it fails
 * if no `tickets.connectors` entry lets a worker read a ticket of the tracker plugin (its `readTools`), since the writer checks for duplicates that way, and says whether Grill is on.
 * Its skill is checked against the contract of the plugin that provides it, never against the words of the instruction: a plugin's contract
 * that does not provide the skill fails it, and one that provides it says which plugin does.
 * @param settings the tickets settings of the host file, or null when it did not parse
 * @param plugins the problems and contracts of the loaded plugins, or null when none were read
 * @param dependencies the repairs the row may carry
 */
export function writerCheck(settings: TicketSettings | null, plugins: PluginProblems | null, dependencies: DoctorDependencies): Check {
  if (settings === null) return ok("ticket writer", "not checked: the host file did not parse");
  if (settings.writer === null) return ok("ticket writer", "no: New ticket is hidden, since tickets.writer is not named");
  const writing = writingOf(settings);
  if (typeof writing === "string") return failed("ticket writer", `yes, but ${writing}`, "name a tracker plugin that declares writer tooling in tickets.providers.tracker");
  const reads = settings.connectors.some((pattern) => writing.readTools.some((tool) => new RegExp(pattern).test(tool)));
  if (!reads) return unreadTrackerCheck(writing, dependencies);
  return writerSkillCheck(settings, plugins);
}

function unreadTrackerCheck(writing: Exclude<ReturnType<typeof writingOf>, string>, dependencies: DoctorDependencies): Check {
  return withRepair(failed("ticket writer", `yes, but no tickets.connectors entry lets it read a ${writing.label} ticket, so it cannot check a new ticket for duplicates`,
    `run \`atomaut onboard\`, which names the ${writing.label} reads in tickets.connectors`), connectorsRepair(writing.readTools, dependencies));
}

function writerSkillCheck(settings: TicketSettings, plugins: PluginProblems | null): Check {
  const grill = settings.terminal === null ? "Grill is off until tickets.terminal is named" : "Grill is on";
  const writers = namedWriters(settings, plugins);
  if (writers.length === 0) return ok("ticket writer", `yes: New ticket is shown, and ${grill}; its skill is not checked against a plugin's contract`);
  const unprovided = writers.find(({ contract, ref }) => !isSkillProvided(contract, ref));
  if (unprovided !== undefined) return unprovidedSkillCheck(unprovided);
  return ok("ticket writer", `yes: New ticket is shown, and ${grill}; its skill is provided by ${writers[0].entry}`);
}

function unprovidedSkillCheck({ entry, ref }: ReturnType<typeof namedWriters>[number]): Check {
  const why = notProvidedWhy(entry, ref);
  return failed("ticket writer", why, fixOf(why));
}

/**
 * The ticket writer's repair: the tracker's read tools named in its connectors, as onboard names them, each as a pattern that lets exactly that tool through.
 * @param readTools the tracker's read tools
 * @param dependencies the repairs that edit the host file
 */
function connectorsRepair(readTools: readonly string[], dependencies: DoctorDependencies): Repair | undefined {
  const { repairs } = dependencies;
  if (repairs === undefined) return undefined;
  const patterns = readTools.map((tool) => `^${escapeRegExp(tool)}$`);
  return guardedRepair(`add ${patterns.join(", ")} to the tracker's connectors in the host file`, () => {
    const backup = repairs.editHostFile((host) => connectorEdits(host, patterns));
    return backup === null ? "the host file already names them" : `added ${patterns.join(", ")} to the tracker's connectors, and the old host file is kept at ${backup}`;
  });
}

/**
 * The edits that add each of `patterns` the host file lacks to every list the tracker's connectors are read from: the tracker block's `connectors` and the old `tickets.connectors`, each that is a list, so the two
 * never come to differ. With neither, a new `connectors` in the tracker block, which must name its `provider`. None when every pattern is there. THROWS on a host with no such block: a block with no `provider` is one
 * the settings reader refuses, and onboard is what writes it.
 * @param host the host file as it parsed
 * @param patterns the connector patterns to add
 */
export function connectorEdits(host: Readonly<Record<string, unknown>>, patterns: readonly string[]): Edit[] {
  return connectorListsOf(host)
    .map(([path, list]) => ({ path, list, missing: patterns.filter((pattern) => !list.includes(pattern)) }))
    .filter(({ missing }) => missing.length > 0)
    .map(({ path, list, missing }) => ({ path, value: [...list, ...missing] }));
}

function connectorListsOf(host: Readonly<Record<string, unknown>>): ConnectorList[] {
  const tracker = namedBlock(host, "tracker");
  const inBlock = ["tickets", "providers", "tracker", "connectors"];
  const present = presentConnectorLists(host, tracker, inBlock);
  if (present.length > 0) return present;
  if (tracker === null) throw new Error("the host file has no tracker block that names its provider to add the connectors to: run `atomaut onboard`, which writes it");
  return [[inBlock, []]];
}

function presentConnectorLists(host: Readonly<Record<string, unknown>>, tracker: ReturnType<typeof namedBlock>, inBlock: string[]): ConnectorList[] {
  const tickets = isRecord(host.tickets) ? host.tickets : {};
  return [
    ...(Array.isArray(tracker?.connectors) ? [[inBlock, tracker.connectors] as ConnectorList] : []),
    ...(Array.isArray(tickets.connectors) ? [[["tickets", "connectors"], tickets.connectors] as ConnectorList] : []),
  ];
}

/**
 * Each `plugin:skill` the writer's run names, of a plugin the session loads with a contract, with that contract. Empty when the run names no such
 * skill, since a plugin that declares nothing is not checked.
 * @param settings the tickets settings of the host file
 * @param plugins the problems and contracts of the loaded plugins, or null when none were read
 */
function namedWriters(settings: TicketSettings, plugins: PluginProblems | null): NamedWriter[] {
  const contracts = plugins?.contracts ?? [];
  const named = skillRefs(hostFactsOf(settings)).filter(({ key }) => key === "writer");
  return named.flatMap((ref) => contracts.filter(({ name }) => name === ref.plugin).map((contract) => ({ ...contract, ref })));
}

/**
 * What the tracker plugin files a new-ticket run's tickets with, or the reason it declares none.
 * @param settings the tickets settings whose providers name the tracker
 */
function writingOf(settings: TicketSettings): ReturnType<typeof trackerWritingOf> | string {
  try {
    return trackerWritingOf(settings.providers);
  } catch (error) {
    return (error as Error).message;
  }
}
