// @ts-check
/**
 * CHECK THE HOST FILE, AND FIX ITS OLD KEYS.
 */

import { parseTicketSettings } from "../../../ticket-mode/settings/settings.ts";
import type { DoctorDeps as DoctorDependencies } from "../doctor-dependencies.types.ts";
import { withRepair, failed, ok } from "./check-row.ts";
import type { Check } from "./check-row.types.ts";
import type { AliasMoveRun, HostFixOptions, HostFixReport, HostReading, UnplannedHostFix } from "./host-file-rows.types.ts";
import { hostFilePath, readOrNull } from "../../paths.ts";
import type { Repair } from "../../../plugins/manifest.types.ts";
import type { ProviderBlock } from "../../../ticket-mode/providers/providers.ts";
import { hasTicketOnlyShape } from "../../../ticket-mode/settings/ticket-only-shape.ts";
import { describeMoves, writeHostFix, planHostFix } from "../../migration/migrate-host.ts";
import type { HostFix } from "../../migration/migrate-host.types.ts";
import { statSync } from "node:fs";
import type { TicketSettings } from "../../../ticket-mode/settings/index.types.ts";
import { knownHostFile } from "../../../ticket-mode/settings/unknown-settings.ts";

export const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * One FAIL row per old key the file still reads (A11-144): the key, and its place under `tickets.providers`. A host file with none is green here. The
 * fix is the same for every row, so the person runs it once.
 * @param settings the ticket settings the host file reads to, or null when it does not read
 * @param dependencies the doctor's readings
 */
export function aliasChecks(settings: TicketSettings | null, dependencies: DoctorDependencies): Check[] {
  if (settings === null) return [];
  const repair = dependencies.repairs === undefined ? undefined : aliasRepair(hostPathOf(dependencies));
  return settings.providers.aliases.map(({ old, new: place, stale }) => withRepair(failed(`alias ${old}`,
    `${old} is read as an alias; its place is ${place}${stale ? ", where its value already is, so it only needs removing" : ""}`, "atomaut doctor --fix"), repair));
}

/**
 * The host file's path, as every reader finds it.
 * @param dependencies the doctor's readings
 */
function hostPathOf(dependencies: DoctorDependencies): string {
  return hostFilePath(dependencies.env, dependencies.home, (file) => textOrNull(dependencies, file));
}

export function textOrNull(dependencies: DoctorDependencies, file: string): string | null {
  try {
    return dependencies.readFile(file);
  } catch {
    return null;
  }
}

/**
 * The old keys' repair (A11-144): each moved into its provider block, the old file kept beside it. One repair for every alias row, so it runs once. `--dry-run` previews the moves and the diff.
 * @param path the host file to repair
 */
function aliasRepair(path: string): Repair {
  const moved = async (options: AliasMoveRun) => {
    const fixed = await fixHostFile(path, { ...options, now: new Date() });
    return { ok: !fixed.refused, line: fixed.lines.join("\n") };
  };
  return { says: "move the old keys into tickets.providers, keeping the old host file beside it", run: () => moved({ dryRun: false }), preview: () => moved({ dryRun: true }) };
}

/**
 * The host file's text, or null when it cannot be read: the file a worker's `gh` account is named in.
 * @param dependencies the doctor's readings
 */
export function hostText(dependencies: DoctorDependencies): string | null {
  try {
    return dependencies.readFile(hostPathOf(dependencies));
  } catch {
    return null;
  }
}

/**
 * The provider block `block` of the host file, when it is one the settings reader takes: an object that names its `provider`.
 * @param host the parsed host file
 * @param block the provider block to read, such as the tracker's
 */
export function namedBlock(host: Readonly<Record<string, unknown>>, block: ProviderBlock): Readonly<Record<string, unknown>> | null {
  const tickets = isRecord(host.tickets) ? host.tickets : {};
  const found = isRecord(tickets.providers) ? tickets.providers[block] : undefined;
  return isRecord(found) && typeof found.provider === "string" ? found : null;
}

/**
 * `noProject` is true only for a host file that read, parsed and was accepted, and that has the ticket-only shape (`hasTicketOnlyShape`: `tickets`, no
 * `primary`, no projects): a machine that runs only the ticket board keeps `clones` and `tickets` and installs no `gh` wrapper, which is rendered from the
 * project's `host.json`. A file that failed any step is not that: the check says why. A host with projects and no `primary` is not that either: its place row
 * shows the refusal the project readers give it.
 * @param dependencies the doctor's readings
 */
export function hostCheck(dependencies: DoctorDependencies): HostReading {
  const path = hostPathOf(dependencies);
  const text = textOrNull(dependencies, path);
  if (text === null) return { check: failed("host file", `${path} cannot be read`, "run `atomaut onboard`"), settings: null, noProject: false };
  return parsedHostCheck(dependencies, path, text);
}

/**
 * The known part is parsed, so a wrong value fails here and an unknown setting has its own row (`unknown-setting-rows.ts`).
 * A file the reader refuses may still hold old keys, which the move plans from the raw JSON.
 * @param dependencies the doctor's readings
 * @param path the host file's path
 * @param text the host file's text
 */
function parsedHostCheck(dependencies: DoctorDependencies, path: string, text: string): HostReading {
  try {
    const parsed: unknown = JSON.parse(text);
    return acceptedHost(dependencies, path, parsed);
  } catch (error) {
    const refused = failed("host file", `${path}: ${(error as Error).message}`, `fix the field it names, or run \`atomaut onboard\``);
    return { check: withRepair(refused, dependencies.repairs === undefined ? undefined : aliasRepair(path)), settings: null, noProject: false };
  }
}

function acceptedHost(dependencies: DoctorDependencies, path: string, parsed: unknown): HostReading {
  const catalog = dependencies.agentOrgPlugins.catalog();
  const settings = parseTicketSettings(knownHostFile(parsed, catalog).host, { home: dependencies.home, machine: undefined, catalog });
  return { check: ok("host file", `${path}: ${Object.keys(settings.clones).length} repositories`), settings, noProject: hasTicketOnlyShape(parsed) };
}

/**
 * The old keys' repair (A11-144): moves the host file's old keys into the provider blocks, with a backup beside it. `--dry-run` says what it would move and
 * writes nothing. Returns the lines to print, and whether the run was refused. A file with no old key to move is refused too: the only caller repairs a failed row,
 * and moving nothing leaves that row failed, so it is not said to be repaired (A11-500).
 * @param path the host file to move the old keys in
 * @param options the run's options
 * @param options.dryRun true to say what would move and write nothing
 * @param options.now the time the backup is named with
 */
async function fixHostFile(path: string, { dryRun, now }: HostFixOptions): Promise<HostFixReport> {
  const text = readOrNull(path);
  if (text === null) return { lines: [`${path} cannot be read`], refused: true };
  const fix = await plannedOrWhy(text);
  if (fix.kind === "unplanned") return { lines: [`${path} is not a host file doctor can migrate: ${fix.reason}`], refused: true };
  if (fix.kind === "nothing") return { lines: [`${path}: ${fix.reason}; nothing is written`], refused: true };
  if (fix.kind === "refused") return { lines: [`${path}: ${fix.reason}`], refused: true };
  const moves = describeMoves(fix.moves).map((line) => `  ${line}`);
  if (dryRun) return { lines: [`${path}: would move, and nothing is written:`, ...moves, "diff:", ...fix.lines], refused: false };
  const backup = writeHostFix(path, text, { after: fix.text, mode: statSync(path).mode & 0o777, now });
  return { lines: [`${path}: moved, and the old file is kept at ${backup}:`, ...moves], refused: false };
}

/** The move planned for a host file's `text`, or `unplanned` with the reason the planner threw. */
async function plannedOrWhy(text: string): Promise<HostFix | UnplannedHostFix> {
  try {
    return await planHostFix(text);
  } catch (error) {
    return { kind: "unplanned", reason: (error as Error).message };
  }
}
