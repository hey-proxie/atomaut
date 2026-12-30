// @ts-check
import type { Applies } from "../../ticket-mode/config-schema/config-schema.types.ts";
import type { NamedRun } from "../../ticket-mode/settings-view/run-knowledge.types.ts";
import type { KeyRow, KeySet, KeysRead } from "../../ticket-mode/settings-view/settings-key-route.types.ts";
import { actionTool } from "../action-tools/action-tool.ts";
import { CONCISE_BYTES, detailText, fitLines } from "../cap.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { DETAIL_SCHEMA, isDetailWanted, KEY_SCHEMA, keyArgument, objectSchema, optionalFlag, optionalText, textArgument } from "../tool-arguments.ts";
import type { Arguments } from "../tool-arguments.types.ts";
import type { ConfigDependencies } from "./config-tools.types.ts";

/** What a key read only when the board starts needs, as the concise answer says it. */
export const BOARD_START = "read only when the board starts: restart_board puts a change in force";
/** What a unit's key needs beyond its own sentence. */
const NOT_BY_RESTART = "restart_board alone does not put it in force";

const bytesOf = (text: string): number => Buffer.byteLength(text, "utf8");

const CONFIG_DESCRIPTION = "Read the host's settings by dotted path, as the Settings page shows them: secrets and key paths are masked, and each key says what puts a change in force. With set, ticket and confirm: true, "
  + "set one key of host.json: the old and new value are recorded in the ticket's Decisions first, the old file is kept as host.json.bak, the file keeps its mode, and a value the config's readers "
  + "refuse writes nothing. Without confirm: true, a set is a preview. A key read only when the board starts names restart_board.";

/**
 * The config tool, over `dependencies`.
 * @param dependencies the board the tool calls
 */
export function configTools(dependencies: ConfigDependencies): Tool[] {
  return [
    actionTool({ name: "config", title: "Read or set a host setting", annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      inputSchema: configSchema(), description: CONFIG_DESCRIPTION },
    (toolArguments) => (toolArguments.set === undefined ? readKeys(dependencies, toolArguments) : setKey(dependencies, toolArguments))),
  ];
}

function configSchema() {
  return objectSchema({
    path: { type: "string", description: "a dotted path of the settings, such as tickets.providers.tracker or tickets.providers.tracker.ticketLabel; every setting when left out of a read" },
    set: { description: "the value to set the key at path to: any JSON value. Leave it out to read" },
    ticket: { ...KEY_SCHEMA, description: "with set: the ticket whose Decisions record the change, before it is written" },
    reason: { type: "string", description: "with set: why, in the person's words (at most 4000 characters)" },
    who: { type: "string", description: "with set: the name the Decisions entry is headed with; the tracker's name for the key's person when left out" },
    confirm: { type: "boolean", description: "with set: true writes the key; without it the change is only previewed" },
    detail: DETAIL_SCHEMA,
  });
}

/**
 * `config(path, set, ticket, reason?, who?, confirm?)`: one key of `host.json` previewed, or, with `confirm: true`, recorded in the ticket's Decisions and written.
 * The change goes through the board's route, not a hand edit of host.json, so secrets are masked and the change is recorded in the ticket's Decisions before it is written. Without confirm: true the route still runs, so the old and new values and any danger are shown before anyone confirms.
 * @param dependencies the board that the change is sent to
 * @param toolArguments the tool's arguments, with the key path and the value to set
 */
async function setKey(dependencies: ConfigDependencies, toolArguments: Arguments): Promise<ToolAnswer> {
  const key = textArgument(toolArguments, "path");
  const ticket = keyArgument(toolArguments, "ticket");
  const reason = optionalText(toolArguments, "reason");
  const who = optionalText(toolArguments, "who");
  const isConfirm = optionalFlag(toolArguments, "confirm") === true;
  const set = (await dependencies.board.send("/api/settings/set", { key: key.trim(), value: toolArguments.set, ticket, ...(reason !== undefined && { reason }), ...(who !== undefined && { who }), confirm: isConfirm }, { accepts: true })) as KeySet;
  return { text: isDetailWanted(toolArguments) ? detailText(set) : conciseSet(set) };
}

/**
 * The concise answer of a set: what was written and where it was recorded, the preview and how to confirm it, or that the key already holds the value. PURE.
 * @param set the board's answer to the set
 */
function conciseSet(set: KeySet): string {
  if (!set.changed) return `${set.key} is already ${set.new}: nothing was written, and no decision was recorded`;
  const change = `${set.key} in host.json from ${set.old} to ${set.new}`;
  if (set.written) return [`set ${change}`, `recorded the decision in ${set.ticket}'s Decisions under "${set.heading ?? ""}"; the old file is kept at ${set.backup ?? "host.json.bak"}`, afterSet(set), ...runLines(set)].join("\n");
  return [`would set ${change}`, ...(set.dangerous === null ? [] : [`dangerous: ${set.dangerous}`]), set.inForce, ...runLines(set),
    `nothing written: call again with confirm: true, which records the change in ${set.ticket}'s Decisions first`].join("\n");
}

/**
 * A list of runs, each with the version it runs.
 * @param runs the runs to name
 */
const named = (runs: readonly NamedRun[]) => runs.map(({ run, version }) => `${run} (${version})`).join(", ");

/** One line for each list of runs the set names, `runsWithoutIt` and `runsNotRead` (HEY-399), none when it names none. PURE. */
function runLines({ runsWithoutIt, runsNotRead }: KeySet): string[] {
  return [
    ...(runsWithoutIt === undefined ? [] : [`not known to the version of these live runs: ${named(runsWithoutIt)}. A version from before unknown settings were ignored may refuse the whole host file in the run's ticket:* and pr:* commands`]),
    ...(runsNotRead === undefined ? [] : [`could not tell whether these live runs know it: ${named(runsNotRead)}`]),
  ];
}

/**
 * What a written key needs to be in force, after the set: `restart_board` for a key read when the board starts. PURE.
 * @param set the board's answer to the set
 */
function afterSet(set: KeySet): string {
  if (set.applies === "board") return "read only when the board starts: run restart_board to put it in force";
  return inForceLine(set.applies, set.inForce) ?? set.inForce;
}

/** The sentence that says what puts a key of `applies` in force, from its schema's `inForce`, or null for one in force now or not changed here. PURE. */
function inForceLine(applies: Applies | null, inForce: string | null): string | null {
  if (applies === "board") return BOARD_START;
  if (applies === "unit") return `${inForce ?? "in force after the units are reinstalled and restarted."} ${NOT_BY_RESTART}`;
  if (applies === "none") return inForce;
  return null;
}

/**
 * `config(path?, detail?)`: the settings at or under `path`, or every one.
 * @param dependencies the board that the settings are read from
 * @param toolArguments the tool's arguments, with the optional path and detail
 */
async function readKeys(dependencies: ConfigDependencies, toolArguments: Arguments): Promise<ToolAnswer> {
  const path = optionalText(toolArguments, "path");
  const read = (await dependencies.board.read(`/api/settings/keys${path === undefined || path.trim() === "" ? "" : `?path=${encodeURIComponent(path.trim())}`}`)) as KeysRead;
  if (isDetailWanted(toolArguments)) return { text: detailText(read, [{ path: ["rows"], drop: "back", get: () => "config with a narrower path" }]) };
  return { text: conciseKeys(read) };
}

/**
 * The concise read: one line per row, then what puts them in force, within the cap; or that no setting is at the path, with the keys near it. PURE.
 * @param read the board's answer to the settings read
 */
function conciseKeys(read: KeysRead): string {
  if (read.rows.length === 0) return `no setting at ${read.path ?? "the host"}${read.near.length === 0 ? "" : `; keys that start alike: ${read.near.join(", ")}`}`;
  const head = `${read.rows.length} setting${read.rows.length === 1 ? "" : "s"}${read.path === null ? "" : ` at ${read.path}`}:`;
  const footer = inForceLines(read.rows).join("\n");
  const lines = read.rows.map(({ key, value, source }) => `${key} = ${value} (${source})`);
  const body = fitLines(head, lines, { limit: CONCISE_BYTES - (footer === "" ? 0 : bytesOf(footer) + 1) });
  return footer === "" ? body : `${body}\n${footer}`;
}

/**
 * What puts the rows in force: each distinct sentence once, prefixed with how many rows it is for when it is not all of them. PURE.
 * @param rows the setting rows that were read
 */
function inForceLines(rows: readonly KeyRow[]): string[] {
  const counts = new Map<string, number>();
  for (const { applies, inForce } of rows) {
    const line = inForceLine(applies, inForce);
    if (line !== null) counts.set(line, (counts.get(line) ?? 0) + 1);
  }
  return [...counts].map(([line, count]) => (count === rows.length ? line : `${count} of these: ${line}`));
}
