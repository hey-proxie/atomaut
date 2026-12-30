// @ts-check
/**
 * module: what the Settings page draws, decided from the schema and what the readers returned, with no file read and no browser
 *
 * THE PAGE DRAWS WHAT THIS RETURNS. Every rule the page's words follow is here, so it is tested without a browser: which state a key is in
 * (`enabled`, `disabled`, `not set` or `default`, always as words, never colour alone), where its value comes from, which keys a refused file takes
 * with it, and how a secret is shown. A secret is never shown: a key file or a secret path shows its path and whether the file exists.
 *
 * THE INPUT IS READ BY THE CALLER (`settings-read.ts`): each file's parsed object, the message each reader refused it with, the saved choices, the
 * queue's number of workers and the plugin install record. This module imports no reader, so a ticket-only machine with no project loads it.
 */
import type { Group } from "../config-schema/config-schema.ts";
import type { ChoicePart, SchemaEntry } from "../config-schema/config-schema.types.ts";
import { pluginLines, wordsOf } from "./plugin-and-connector-words.ts";
import type { Row, Section, SettingsPage,Unplaced, View, ViewInput } from "./settings-view.types.ts";
import { rowsOf } from "./settings-view/key-rows.ts";
export type { PluginLine } from "./plugin-and-connector-words.types.ts";

/** The order the page draws its sections in: the three providers the chairman sees first, then the rest, with the machine's plumbing last (A11-146). */
export const PAGE_ORDER: readonly Group[] = ["Tracker", "Exposure", "Code host", "Publisher", "Reviewer", "Conventions plugin", "Workers", "Events", "Project", "Machine"];

/**
 * Whether the last segment of a key is `model` or `effort`.
 * @param key the key to check
 */
const doesNameModelOrEffort = (key: string): boolean => ["model", "effort"].includes(key.slice(key.lastIndexOf(".") + 1));

/** The built-in value of each choice, which applies when `choice.json` names none. */
const CHOICE_BUILT_IN: Readonly<Record<ChoicePart, string>> = { model: "opus", effort: "high", planModel: "opus", planEffort: "high", writerModel: "opus", writerEffort: "high" };

/** Which section reads a host.json key: ticket mode reads its block and the few top-level keys it shares with the board. */
const TICKET_READ = /^(tickets(\.|$)|clones(\.|$)|stateDir$|binDir$)/;

/** The reason a choice or the number of workers is changed by the controls below the sections, not in place. */
const CONTROLS_ABOVE = "changed with the controls below the sections, not in place";

/**
 * The settings page's view: each group's rows in the page's order, the refused files and what they say, the notes, the plugins, and the words of the connectors and deny rules.
 * Every group is drawn in the page's order, even one with no rows: the plugins and connectors are drawn in one of them, and the page skips the rest when empty.
 * @param input the page's input
 */
export function settingsView(input: ViewInput): View {
  const sections = [input.host, input.tickets, input.project];
  const refusals = sections.flatMap((section) => (section.refusal === null ? [] : { file: section.file, message: section.refusal }));
  const rows = rowsOfEntries(input);
  const groups = PAGE_ORDER.map((group) => ({ group, rows: rows.filter((row) => row.group === group).map((row): Row => ({ ...row, page: settingsPageOf(row) })) }));
  return { groups, refusals, notes: input.notes, plugins: pluginLines(input.plugins), contract: input.contract ?? [], words: wordsOf(input.tickets.refusal === null ? input.tickets.raw : null) };
}

/**
 * The rows of every schema entry the page draws, in the schema's order. A list's element keys (`tickets.deny[].pattern`) are shown under their list, by `elementRows`, never on their own.
 * @param input the page's input
 */
function rowsOfEntries(input: ViewInput): Unplaced[] {
  return input.entries.flatMap((entry): Unplaced[] => {
    if (entry.key.includes("[]")) return [];
    if (entry.file === "choice.json") return [choiceRow(entry, input)];
    const section = sectionOf(entry, input);
    if (section.refusal !== null || section.raw === null) return [];
    if (entry.key === "tickets.max") return [queueRow(entry, input)];
    return rowsOf(entry, input);
  });
}

/**
 * The page's queue line: the number of workers, and which file it came from.
 * @param entry the schema entry of the workers' number
 * @param input the page's input, whose queue holds the number
 */
function queueRow(entry: SchemaEntry, input: ViewInput): Unplaced {
  const { max, source } = input.queue;
  return { key: entry.key, file: entry.file, group: entry.group, value: String(max), state: source === "built-in default" ? "default" : "enabled", source,
    explanation: entry.explanation, breaks: entry.breaks, depth: 0, secret: false, input: null, raw: null, editable: false, why: CONTROLS_ABOVE, alias: null, default: entry.default, inForce: null, inUse: true, nest: null };
}

/**
 * A choice the page's controls change: the saved one, else the host file's writer value, else the built-in one.
 * @param entry the schema entry of the choice
 * @param input the page's input, whose choices hold the saved and the host values
 */
function choiceRow(entry: SchemaEntry, input: ViewInput): Unplaced {
  const part = entry.key as ChoicePart;
  const saved = input.choice.saved[part];
  const hostValue = part === "writerModel" || part === "writerEffort" ? input.choice.host[part] : undefined;
  const base = { key: entry.key, file: entry.file, group: entry.group, explanation: entry.explanation, breaks: entry.breaks, depth: 0, secret: false, input: null, raw: null,
    editable: false, why: CONTROLS_ABOVE, alias: null, default: entry.default, inForce: null, inUse: true, nest: null };
  if (saved !== undefined) return { ...base, value: saved, state: "enabled", source: "choice.json" };
  if (hostValue !== undefined) return { ...base, value: hostValue, state: "default", source: "host.json" };
  return { ...base, value: CHOICE_BUILT_IN[part], state: "default", source: "built-in default" };
}

function sectionOf(entry: SchemaEntry, input: ViewInput): Section {
  if (entry.file === "project.json") return input.project;
  return TICKET_READ.test(entry.key) ? input.tickets : input.host;
}

/**
 * The page of the split a row is on, first match wins: a model or an effort (a `choice.json` row, or a host-file key whose last segment is `model` or `effort`) is Models; the
 * `Workers` group is Workers; everything else is Machine, which takes the groups the design boards place no key of (Tracker, Exposure, Code host, Publisher, Reviewer, Events and
 * Project) because each sits beside Conventions plugin or Machine in `PAGE_ORDER`.
 *
 * @param seams the key, the file and the group of the row
 * @param seams.key the key of the row
 * @param seams.file the file the row is read from
 * @param seams.group the group the row is drawn in
 * @returns the page
 */
export function settingsPageOf({ key, file, group }: Pick<Unplaced, "key" | "file" | "group">): SettingsPage {
  const isOnModelsPage = file === "choice.json" || (file === "host.json" && doesNameModelOrEffort(key));
  if (isOnModelsPage) return "models";
  return group === "Workers" ? "workers" : "machine";
}
