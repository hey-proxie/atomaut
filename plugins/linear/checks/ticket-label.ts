/** The `ticket label` row: the label tickets are filed with is set and in the team, and its repairs. */

import type { PluginDependencies } from "../../../src/plugins/manifest/dependencies.types.ts";
import type { PluginCheck, PluginRepairs, Repair } from "../../../src/plugins/manifest/doctor.types.ts";
import type { PluginSettings } from "../../../src/plugins/manifest/module.types.ts";
import type { FilingLabels, HostTickets, Making, RepairedSetup, TrackerBlockShape, TrackerPreflight } from "../checks.types.ts";
import { AGAIN_FIX, failed, messageOf, ok, textOf } from "./check-row.ts";
import { creating } from "./creating.ts";

/** The setting the ticket label is read from, as the row and its fix name it. */
const LABEL_SETTING = "tickets.providers.tracker.ticketLabel";

/** The label the tracker contract and its fake file with (A11-476): the one the `ticket label` row's repair writes, and creates in a team with none like it (HEY-8). */
export const TICKET_MODE_LABEL = "Ticket mode";

const LABEL_ROW = "ticket label";
const SET_LABEL_FIX = `set ${LABEL_SETTING} to the label tickets are filed with`;

/**
 * The label `file_ticket` gives every ticket it files (A11-500): it fails when the block's `settings` leave `ticketLabel` unset or name a label the team `tracker` files in lacks, since `file_ticket` then refuses
 * every call, and it names the team's labels. A team with no label like the one wanted ({@link TICKET_MODE_LABEL} when none is set) is repaired, from `dependencies`, by creating it (HEY-8). An unset label with exactly one
 * candidate for {@link TICKET_MODE_LABEL} ({@link isOneTicketModeLabel}) is repaired by writing it; any other choice of which label tickets are filed with is one no command knows. Labels that cannot be read leave the
 * row unknown, which is not a pass.
 *
 * @param settings the tracker block's settings, as the host file holds them
 * @param dependencies the seams the repair is made with
 * @param tracker the tracker the labels are read from
 */
export async function labelCheck(settings: PluginSettings, dependencies: PluginDependencies, tracker: TrackerPreflight): Promise<PluginCheck> {
  const label = ticketLabelOf(settings);
  try {
    return await readLabels(label, dependencies, tracker);
  } catch (error) {
    return unreadLabels(label, messageOf(error));
  }
}

/** The `ticketLabel` of the block's `settings` (A11-476): the label `file_ticket` gives every ticket it files, or null when it is unset or blank. PURE. */
export const ticketLabelOf = (settings: PluginSettings): string | null => textOf(settings.ticketLabel);

/** The row for `label` against the labels `tracker` lists, repaired with the deps' `repairs`. THROWS when it cannot be asked. */
async function readLabels(label: string | null, { repairs }: PluginDependencies, tracker: TrackerPreflight): Promise<PluginCheck> {
  const team = await tracker.filingTeam();
  return judgeLabel(label, { team, labels: await tracker.setup.labels(team) }, { repairs, setup: tracker.setup });
}

/** The `ticket label` row when the labels could not be read for the reason `why`, with the `label` the block names. */
function unreadLabels(label: string | null, why: string): PluginCheck {
  return label === null ? failed(LABEL_ROW, `${LABEL_SETTING} is not set, so \`file_ticket\` refuses every ticket, and the team's labels could not be read: ${why}`, SET_LABEL_FIX)
    : failed(LABEL_ROW, `${LABEL_SETTING} is ${label}, and whether the team a ticket is filed in has it is unknown: its labels could not be read: ${why}`, AGAIN_FIX);
}

/** The `ticket label` row for the `label` the block names against the labels of the team in `held`, with a repair made with `making` where one is safe. */
function judgeLabel(label: string | null, held: FilingLabels, making: Making): PluginCheck {
  const { team, labels } = held;
  if (label !== null && labels.includes(label)) return ok(LABEL_ROW, `${label}, which team ${team} has`);
  const row = failedLabel(label, held);
  const repair = labelRepairOf(label, held, making);
  return repair === undefined ? row : { ...row, repair };
}

/** The failing row for a `label` that is unset, or that is not among the `labels` of the `team`. */
function failedLabel(label: string | null, { team, labels }: FilingLabels): PluginCheck {
  const listed = labels.length === 0 ? `team ${team} has no labels` : `team ${team}'s labels are ${[...new Set(labels)].join(", ")}`;
  return label === null ? failed(LABEL_ROW, `${LABEL_SETTING} is not set, so \`file_ticket\` refuses every ticket: ${listed}`, SET_LABEL_FIX)
    : failed(LABEL_ROW, `${LABEL_SETTING} is ${label}, which team ${team} lacks, so \`file_ticket\` refuses every ticket: ${listed}`, `set ${LABEL_SETTING} to one of team ${team}'s labels, or add a label named ${label} to the team`);
}

/**
 * The repair of a failing row for `label` against the labels in `held`, run by `repairs` and made through `setup`. A label like the wanted one is not made twice, so one that differs only in case is a person's to choose. A setting that is
 * only written needs no consent (`Repair.atOnboarding`).
 */
function labelRepairOf(label: string | null, held: FilingLabels, { repairs, setup }: Making): Repair | undefined {
  if (repairs === undefined) return undefined;
  if (label === null && isOneTicketModeLabel(held.labels)) return { ...repairs.guarded(`write ${LABEL_SETTING} as ${TICKET_MODE_LABEL}`, () => writeLabelSetting(repairs)), atOnboarding: true };
  const wanted = label ?? TICKET_MODE_LABEL;
  const taken = held.labels.some((name) => name.trim().toLowerCase() === wanted.toLowerCase());
  return taken ? undefined : newLabelRepair(label, held.team, { repairs, setup });
}

/**
 * The repair that creates in `team`, through `setup`, the label the block's `label` names, or {@link TICKET_MODE_LABEL} when it names none, which `repairs` then write as the setting: a host file it cannot be written
 * to is refused before anything is made.
 */
function newLabelRepair(label: string | null, team: string, { repairs, setup }: RepairedSetup): Repair {
  const wanted = label ?? TICKET_MODE_LABEL;
  const creates = `the label "${wanted}" in Linear team ${team}`;
  return creating(repairs, { creates, andThen: label === null ? ` and write ${LABEL_SETTING} as it` : "" }, async () => {
    if (label === null) refuseUnwritableSetting(repairs);
    await setup.createLabel(team, wanted);
    return label === null ? `created ${creates}; ${writeLabelSetting(repairs)}` : `created ${creates}`;
  });
}

/**
 * Writes the label setting as {@link TICKET_MODE_LABEL} (A11-500), through the host-file writer of `repairs`, which keeps the old file beside it, and says what it did. A tracker block that names no provider is
 * onboard's to write whole, and a label set since the row was read is left as it is.
 */
function writeLabelSetting(repairs: PluginRepairs): string {
  const backup = repairs.editHostFile((host) => (ticketLabelOf(trackerBlockOf(host)) === null ? [{ path: ["tickets", "providers", "tracker", "ticketLabel"], value: TICKET_MODE_LABEL }] : []));
  return backup === null ? `${LABEL_SETTING} is set already, so nothing was written` : `wrote ${LABEL_SETTING} as ${TICKET_MODE_LABEL}, and the old host file is kept at ${backup}`;
}

/** THROWS when the host file, read through `repairs`, has no tracker block for the label to be written in. It edits nothing. */
function refuseUnwritableSetting(repairs: PluginRepairs): void {
  repairs.editHostFile((host) => { trackerBlockOf(host); return []; });
}

/** The tracker block of `host`. THROWS when it has none that names its provider, which is onboard's to write whole. */
function trackerBlockOf(host: Readonly<Record<string, unknown>>): PluginSettings {
  const tracker = (host.tickets as HostTickets | undefined)?.providers?.tracker;
  if (typeof tracker !== "object" || tracker === null || typeof (tracker as TrackerBlockShape).provider !== "string") {
    throw new Error("the host file has no tracker block that names its provider to put the label in: run `atomaut onboard`, which writes it");
  }
  return tracker as PluginSettings;
}

/**
 * Whether the labels leave exactly one candidate for {@link TICKET_MODE_LABEL}: one label of exactly that name, and no other that differs from it only in case or spaces. Two candidates (the team's and the
 * workspace's, or `Ticket mode` beside `ticket mode`) are a choice of which label tickets are filed with, which no command knows (A11-500). PURE.
 *
 * @param labels the label names the team lists
 */
export function isOneTicketModeLabel(labels: readonly string[]): boolean {
  const candidates = labels.filter((name) => name.trim().toLowerCase() === TICKET_MODE_LABEL.toLowerCase());
  return candidates.length === 1 && candidates[0] === TICKET_MODE_LABEL;
}
