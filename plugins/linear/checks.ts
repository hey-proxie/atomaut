// @ts-check
import type { Repair } from "../../src/plugins/manifest.types.ts";
import type { PluginSettings } from "../../src/plugins/manifest.types.ts";
import type { PluginRepairs } from "../../src/plugins/manifest.types.ts";
import type { PluginDeps } from "../../src/plugins/manifest.types.ts";
import type { PluginCheck } from "../../src/plugins/manifest.types.ts";
import type { NewStateType } from "../../src/plugins/contracts/tracker.ts";
import type { TrackerSetup } from "../../src/plugins/contracts/tracker.types.ts";
import { join } from "node:path";
import { CALLS_FILE, describeCounts, isFlagged, readCounts } from "./call-log.ts";
import { describeSource, keySource, readLinearKey, type KeySource } from "./key.ts";
import { rowCalls } from "./linear.ts";
import { linearSetup } from "./setup.ts";

const ok = (name: string, detail: string): PluginCheck => ({ name, ok: true, detail, fix: null });
const failed = (name: string, detail: string, fix: string): PluginCheck => ({ name, ok: false, detail, fix });

/**
 * The key is readable from where the block says, and a key file is readable by no one else. The key is read only to prove it is there, and is never printed.
 *
 * @param settings the tracker block's settings, as the host file holds them
 * @param deps the seams core gives the plugin: the file reader, exec and file modes
 */
export function keyCheck(settings: PluginSettings, deps: PluginDeps): PluginCheck {
  const source = sourceOrFailure(settings);
  if ("ok" in source) return source;
  return unreadableKeyCheck(source, deps) ?? keyModeCheck(source, deps);
}

/** Where `settings` say the key is, or the failed row that says what is wrong with them. */
function sourceOrFailure(settings: PluginSettings): KeySource | PluginCheck {
  try {
    return keySource(settings.key);
  } catch (error) {
    return failed("tracker key", (error as Error).message, "fix tickets.providers.tracker.key");
  }
}

/** The failed row of a key `deps` cannot read from `source`, or null when they can. */
function unreadableKeyCheck(source: KeySource, deps: PluginDeps): PluginCheck | null {
  try {
    keyOf(source, deps);
    return null;
  } catch {
    return failed("tracker key", `nothing readable at ${describeSource(source)}`, "keychain" in source
      ? `security add-generic-password -a "$USER" -s ${source.keychain} -w`
      : `write your Linear personal API key to ${source.path} with mode 600, or run \`atomaut onboard\``);
  }
}

/** The row of a readable key of `source`: it fails for a key file `deps` says others can read. */
function keyModeCheck(source: KeySource, deps: PluginDeps): PluginCheck {
  const mode = "path" in source ? deps.mode(source.path) : null;
  if ("path" in source && mode !== null && (mode & 0o077) !== 0) {
    return failed("tracker key", `${source.path} can be read by other users (mode ${(mode & 0o777).toString(8)})`, `chmod 600 ${source.path}`);
  }
  return ok("tracker key", `readable from ${describeSource(source)}`);
}

/** The key as the Keychain or the file gives it, through the deps' seams: `security` prints it on stdout, and a program that fails is a key that cannot be read, with its status carried so the refusal can tell a missing item from a locked Keychain (HEY-180).
 *
 * @param source where the key is kept, as the block names it
 * @param deps the exec and readFile the key is read through
 */
export function keyOf(source: KeySource, deps: Pick<PluginDeps, "exec" | "readFile">): string {
  const security = (args: string[]): string => {
    const result = deps.exec("security", args);
    if (result.status !== 0) throw Object.assign(new Error(result.stderr), { status: result.status });
    return result.stdout;
  };
  return readLinearKey(source, security, deps.readFile);
}

/** `claude mcp list` connects to each server, so it is given a minute, as doctor always gave it. */
const MCP_LIST_MS = 60_000;

/**
 * Linear's MCP, which workers and planners read their tickets through, connected for Claude Code. It is read from `claude mcp list`, which connects to each server, so "connected" is a real answer.
 *
 * @param deps the exec that runs `claude`
 */
export function mcpCheck(deps: PluginDeps): PluginCheck {
  const listed = mcpList(deps);
  const add = "run `atomaut onboard`, which registers it with the Linear key, or `claude mcp add --scope user --transport http linear https://mcp.linear.app/mcp --header \"Authorization: Bearer <key>\"`";
  if (listed === null) return failed("linear mcp", "`claude mcp list` could not run", "install Claude Code and put `claude` on PATH, then run `atomaut onboard`");
  const line = listed.split("\n").find((entry) => entry.startsWith("linear:"));
  if (line === undefined) return failed("linear mcp", "Claude Code has no `linear` MCP, so workers cannot read their tickets", add);
  return /Connected/.test(line) ? ok("linear mcp", line.trim())
    : failed("linear mcp", line.trim(), "`claude mcp get linear` says why; a key that changed is fixed by `claude mcp remove linear --scope user`, then `atomaut onboard`");
}

/**
 * What `claude mcp list` printed, or null when it could not run.
 *
 * @param deps the exec that runs `claude`
 */
function mcpList(deps: Pick<PluginDeps, "exec">): string | null {
  const result = deps.exec("claude", ["mcp", "list"], { timeoutMs: MCP_LIST_MS });
  return result.status === 0 ? result.stdout : null;
}

/** What a person does when the calls count cannot be read: the board writes it afresh after its next call to Linear. */
const UNKNOWN_FIX = `remove the file; the board writes ${CALLS_FILE} afresh with its next call to Linear, and the row reads the rate again`;

/** Whether a read failed because the file is not there (ENOENT), as against a file that is there and could not be read.
 *
 * @param err the error the read threw
 */
const isMissing = (err: unknown): boolean =>
  (err as { code?: unknown } | null)?.code === "ENOENT" || (err instanceof Error && /ENOENT/.test(err.message));

/**
 * The board's calls to Linear over the last hour (A11-359): the count the board writes beside its state (`call-log.ts`), flagged when more than one call in a hundred failed. A board that has made no call in the hour, or has
 * never written the count, has nothing to flag. A count that is there and cannot be read or parsed fails: the health it reports is unknown, not fine.
 *
 * @param deps the board's state directory, its file reader and its repairs
 * @param now the time the count is read at, in milliseconds
 */
export function callsCheck(deps: Pick<PluginDeps, "readFile" | "stateDir" | "repairs">, now: number = Date.now()): PluginCheck {
  const path = join(deps.stateDir, CALLS_FILE);
  const read = readCallsFile(path, deps);
  return "ok" in read ? read : countsCheck(read.text, now, { path, repairs: deps.repairs });
}

const CALLS_ROW = "linear calls";

/**
 * The text of the calls count at `path` as `deps` read it, or the row to answer with when there is none to read. Only a file that is not there means "no call yet"; one that is there and cannot be read leaves the board's Linear health unknown, which is not a pass.
 *
 * @param path the calls count's file
 * @param deps the reader and the repairs the row is answered with
 */
function readCallsFile(path: string, deps: Pick<PluginDeps, "readFile" | "repairs">): { text: string } | PluginCheck {
  try {
    return { text: deps.readFile(path) };
  } catch (err) {
    if (isMissing(err)) return ok(CALLS_ROW, "the board has recorded no call to Linear yet");
    return unknownCalls(CALLS_ROW, `${CALLS_FILE} could not be read (${err instanceof Error ? err.message : String(err)}), so whether the board's calls to Linear fail is unknown`, { path, repairs: deps.repairs });
  }
}

/** The row for the calls count written as `text`, as it reads at `now`; `file` is where it is kept, and the repairs to offer for one that is no count. */
function countsCheck(text: string, now: number, file: Readonly<{ path: string; repairs: PluginRepairs | undefined }>): PluginCheck {
  const counts = readCounts(text);
  if (counts === null) return unknownCalls(CALLS_ROW, `${CALLS_FILE} is not a count of calls, so whether the board's calls to Linear fail is unknown`, file);
  if (now - counts.at >= counts.windowMs) return ok(CALLS_ROW, "the board has made no call to Linear in the last hour");
  const said = describeCounts(counts);
  return isFlagged(counts)
    ? failed(CALLS_ROW, said, "the board's connections to Linear are failing: read its journal for the `Linear: a call failed` lines and their reasons (`ECONNRESET`, `UND_ERR_SOCKET`, a timeout)")
    : ok(CALLS_ROW, said);
}

/** The calls count's row, failed with `detail`, and the repair {@link UNKNOWN_FIX} asks of a person, where the deps give repairs (A11-500): the file moved aside, so the board writes it afresh and nothing is lost.
 *
 * @param name the calls count's row name
 * @param detail why the row fails
 * @param file the calls count's file, and the repairs this run has
 * @param file.path the calls count's file
 * @param file.repairs the repairs this run has, when it has any
 */
function unknownCalls(name: string, detail: string, { path, repairs }: Readonly<{ path: string; repairs: PluginRepairs | undefined }>): PluginCheck {
  const row = failed(name, detail, UNKNOWN_FIX);
  return repairs === undefined ? row : { ...row, repair: repairs.guarded(`move ${path} aside, so the board writes it afresh`, () => `moved ${path} to ${repairs.moveAside(path)}`) };
}

/**
 * What the tracker's rows ask of it (HEY-8): the team a ticket with no parent is filed in, what its setup reads and creates, and a ticket by key (null when there is none). Linear's, or a test's tracker.
 */
export type TrackerPreflight = Readonly<{
  filingTeam: () => Promise<string>;
  setup: TrackerSetup;
  readTicket: (key: string) => Promise<unknown>;
}>;

/**
 * The rows about the tracker's team (HEY-8): the states the block's `settings` name are there, the ticket label is, and so is the epic of the board's own tickets, as `deps` name it. `tracker` is what
 * they are read from and repaired through, and its team is read once for all of them.
 */
export async function trackerRows(settings: PluginSettings, deps: PluginDeps, tracker: TrackerPreflight = linearPreflight(settings, deps)): Promise<PluginCheck[]> {
  let team: Promise<string> | undefined;
  const asked: TrackerPreflight = { ...tracker, filingTeam: () => (team ??= tracker.filingTeam()) };
  return Promise.all([statesCheck(settings, deps, asked), labelCheck(settings, deps, asked), epicCheck(deps, asked)]);
}

/** How long a repair's write to Linear may take: a write cut short after Linear applied it is reported as failed though it was made, so it is given longer than a row's read. */
const WRITE_CALL_MS = 30_000;

/** Linear's {@link TrackerPreflight} for the block `settings` through `deps`. The key is read when the first call is made, so a key that cannot be read fails the row that asked. */
function linearPreflight(settings: PluginSettings, deps: PluginDeps): TrackerPreflight {
  let key: string | undefined;
  const callsCutAt = (cutMs?: number) => rowCalls({ key: (key ??= keyOf(keySource(settings.key), deps)), request: deps.freshFetch ?? deps.fetch, cutMs });
  const setup = linearSetup({ query: async (text, variables) => callsCutAt(text.startsWith("mutation") ? WRITE_CALL_MS : undefined).query(text, variables), create: async (creation) => callsCutAt(WRITE_CALL_MS).create(creation) }, deps.pick);
  return { setup, filingTeam: setup.filingTeam, readTicket: async (identifier) => callsCutAt().issue(identifier, "id") };
}

const STATES_ROW = "tracker states";
const AGAIN_FIX = "fix what it names, then run `atomaut doctor` again";
const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** A state a setting names, with the type it is made with when the team lacks it. */
type WantedState = Readonly<{ name: string; type: NewStateType }>;

/** What a repair is made with: the repairs, where this run has them, and the tracker's setup. */
type Making = Readonly<{ repairs: PluginRepairs | undefined; setup: TrackerSetup }>;

/** The working state and the planned state, as far as `settings` set them, are states of the team `tracker` files in. A missing one fails, and its repair, from `deps`, creates it. */
async function statesCheck(settings: PluginSettings, deps: PluginDeps, tracker: TrackerPreflight): Promise<PluginCheck> {
  const wanted = wantedStates(settings);
  return wanted.length === 0 ? ok(STATES_ROW, "no planned or working state is set, so none is checked") : statesRow(wanted, deps, tracker);
}

/** The states the block's `settings` name, the planned one first; one the block leaves unset is not there, and one both settings name is there once. PURE. */
function wantedStates(settings: PluginSettings): WantedState[] {
  const named = ([["plannedState", "unstarted"], ["workingState", "started"]] as const).flatMap(([setting, type]) => {
    const name = textOf(settings[setting]);
    return name === null ? [] : [{ name, type }];
  });
  return named.filter(({ name }, index) => named.findIndex((other) => other.name === name) === index);
}

/** The row of the `wanted` states as `tracker` holds them, with its repair from `deps`; a tracker that cannot be asked leaves it unknown, which is not a pass. */
async function statesRow(wanted: readonly WantedState[], deps: PluginDeps, tracker: TrackerPreflight): Promise<PluginCheck> {
  try {
    return await readStates(wanted, deps, tracker);
  } catch (err) {
    return failed(STATES_ROW, `whether the team a ticket is filed in has ${stateWords(wanted)} is unknown: its states could not be read: ${messageOf(err)}`, AGAIN_FIX);
  }
}

/** The `wanted` states judged against those `tracker` lists, repaired with the deps' `repairs`. THROWS when it cannot be asked. */
async function readStates(wanted: readonly WantedState[], { repairs }: PluginDeps, tracker: TrackerPreflight): Promise<PluginCheck> {
  const team = await tracker.filingTeam();
  const held = (await tracker.setup.states(team)).map(({ name }) => name);
  return judgeStates({ team, held, wanted }, { repairs, setup: tracker.setup });
}

/** `the state "Planned" (unstarted)`, or `the states "Planned" (unstarted) and "In Progress" (started)`, of `states`. PURE. */
const stateWords = (states: readonly WantedState[]): string => `the ${states.length === 1 ? "state" : "states"} ${states.map(({ name, type }) => `"${name}" (${type})`).join(" and ")}`;

/** The row for the `wanted` states against those `held` by the `team`, with a repair made with `making`. */
function judgeStates({ team, held, wanted }: Readonly<{ team: string; held: readonly string[]; wanted: readonly WantedState[] }>, making: Making): PluginCheck {
  const missing = wanted.filter(({ name }) => !held.includes(name));
  if (missing.length === 0) return ok(STATES_ROW, `team ${team} has ${stateWords(wanted)}`);
  const row = failed(STATES_ROW, `team ${team} lacks ${stateWords(missing)}: its states are ${held.join(", ")}`,
    "run `atomaut doctor --fix`, which creates what is missing, or set tickets.providers.tracker.plannedState and workingState to states the team has");
  return making.repairs === undefined ? row : { ...row, repair: statesRepair(team, missing, { repairs: making.repairs, setup: making.setup }) };
}

/** The repair that creates the `missing` states in `team`, through `setup`, run by `repairs`. */
function statesRepair(team: string, missing: readonly WantedState[], { repairs, setup }: Readonly<{ repairs: PluginRepairs; setup: TrackerSetup }>): Repair {
  const creates = `${stateWords(missing)} in Linear team ${team}`;
  return creating(repairs, { creates }, async () => {
    for (const { name, type } of missing) await setup.createState(team, name, type);
    return `created ${creates}`;
  });
}

/** A repair from `repairs` that makes `creates` in the tracker by `work`, and then does what `andThen` says: it runs only where a person consented (`Repair.creates`). */
const creating = (repairs: PluginRepairs, { creates, andThen = "" }: Readonly<{ creates: string; andThen?: string }>, work: () => Promise<string>): Repair =>
  ({ ...repairs.guarded(`create ${creates}${andThen}`, work), creates });

/** The setting the ticket label is read from, as the row and its fix name it. */
const LABEL_SETTING = "tickets.providers.tracker.ticketLabel";

/** The label the tracker contract and its fake file with (A11-476): the one the `ticket label` row's repair writes, and creates in a team with none like it (HEY-8). */
export const TICKET_MODE_LABEL = "Ticket mode";

const LABEL_ROW = "ticket label";
const SET_LABEL_FIX = `set ${LABEL_SETTING} to the label tickets are filed with`;

/**
 * The label `file_ticket` gives every ticket it files (A11-500): it fails when the block's `settings` leave `ticketLabel` unset or name a label the team `tracker` files in lacks, since `file_ticket` then refuses
 * every call, and it names the team's labels. A team with no label like the one wanted ({@link TICKET_MODE_LABEL} when none is set) is repaired, from `deps`, by creating it (HEY-8). An unset label with exactly one
 * candidate for {@link TICKET_MODE_LABEL} ({@link oneTicketModeLabel}) is repaired by writing it; any other choice of which label tickets are filed with is one no command knows. Labels that cannot be read leave the
 * row unknown, which is not a pass.
 */
async function labelCheck(settings: PluginSettings, deps: PluginDeps, tracker: TrackerPreflight): Promise<PluginCheck> {
  const label = ticketLabelOf(settings);
  try {
    return await readLabels(label, deps, tracker);
  } catch (err) {
    return unreadLabels(label, messageOf(err));
  }
}

/** `value` without the spaces around it, or null when it is no text or blank. PURE. */
const textOf = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value.trim() : null);

/** The `ticketLabel` of the block's `settings` (A11-476): the label `file_ticket` gives every ticket it files, or null when it is unset or blank. PURE. */
export const ticketLabelOf = (settings: PluginSettings): string | null => textOf(settings.ticketLabel);

/** The team a ticket with no parent is filed in, and the labels it can give one: one name per label, so a name the team and the workspace both hold is there twice. */
type FilingLabels = Readonly<{ team: string; labels: readonly string[] }>;

/** The row for `label` against the labels `tracker` lists, repaired with the deps' `repairs`. THROWS when it cannot be asked. */
async function readLabels(label: string | null, { repairs }: PluginDeps, tracker: TrackerPreflight): Promise<PluginCheck> {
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
  if (label === null && oneTicketModeLabel(held.labels)) return { ...repairs.guarded(`write ${LABEL_SETTING} as ${TICKET_MODE_LABEL}`, () => writeLabelSetting(repairs)), atOnboarding: true };
  const wanted = label ?? TICKET_MODE_LABEL;
  const taken = held.labels.some((name) => name.trim().toLowerCase() === wanted.toLowerCase());
  return taken ? undefined : newLabelRepair(label, held.team, { repairs, setup });
}

/**
 * The repair that creates in `team`, through `setup`, the label the block's `label` names, or {@link TICKET_MODE_LABEL} when it names none, which `repairs` then write as the setting: a host file it cannot be written
 * to is refused before anything is made.
 */
function newLabelRepair(label: string | null, team: string, { repairs, setup }: Readonly<{ repairs: PluginRepairs; setup: TrackerSetup }>): Repair {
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
  const tracker = (host.tickets as { providers?: { tracker?: unknown } } | undefined)?.providers?.tracker;
  if (typeof tracker !== "object" || tracker === null || typeof (tracker as { provider?: unknown }).provider !== "string") {
    throw new Error("the host file has no tracker block that names its provider to put the label in: run `atomaut onboard`, which writes it");
  }
  return tracker as PluginSettings;
}

const EPIC_ROW = "dependency epic";
const EPIC_SETTING = "tickets.dependencyEpic";

/** The epic a repair makes. It carries no label, so the board never picks it as work. */
const DEPENDENCY_EPIC = Object.freeze({
  title: "Dependency updates",
  description: `Dependency updates belong to this epic. Every ticket the board files of its own accord goes to this ticket's team. \`${EPIC_SETTING}\` in the host file names it.`,
});

/** The epic of the board's own tickets, as `deps` name it: a warning while it is unset, and a failure when `tracker` has no such ticket. Either repair creates one and writes its key. */
function epicCheck(deps: PluginDeps, tracker: TrackerPreflight): Promise<PluginCheck> {
  const epic = deps.dependencyEpic ?? null;
  const making = { repairs: deps.repairs, setup: tracker.setup };
  return epic === null ? unsetEpic(tracker, making) : namedEpic(epic, tracker, making);
}

/** The warning while no epic is set, with the repair made with `making` in the team `tracker` files in. */
async function unsetEpic(tracker: TrackerPreflight, making: Making): Promise<PluginCheck> {
  const row: PluginCheck = { ...ok(EPIC_ROW, `${EPIC_SETTING} is not set, so the board files no ticket of its own`), warning: true,
    fix: `run \`atomaut doctor --fix\`, which creates the epic, or set ${EPIC_SETTING} to a ticket's key` };
  return withEpicRepair(row, null, { tracker, making });
}

/** The row for the `epic` the host names, as `tracker` reads it. One that cannot be asked about says nothing about the epic, so nothing is offered, made with `making`, in its place. */
async function namedEpic(epic: string, tracker: TrackerPreflight, making: Making): Promise<PluginCheck> {
  try {
    return (await tracker.readTicket(epic)) === null ? await goneEpic(epic, tracker, making) : ok(EPIC_ROW, `${epic}, which the tracker has`);
  } catch (err) {
    return failed(EPIC_ROW, `whether the tracker has ${EPIC_SETTING} ${epic} is unknown: it could not be read: ${messageOf(err)}`, AGAIN_FIX);
  }
}

/** The failing row for an `epic` the tracker has no ticket for, with the repair made with `making` in the team `tracker` files in. */
async function goneEpic(epic: string, tracker: TrackerPreflight, making: Making): Promise<PluginCheck> {
  const row = failed(EPIC_ROW, `${EPIC_SETTING} is ${epic}, which the tracker has no ticket for, so the board files no ticket of its own`,
    `run \`atomaut doctor --fix\`, which creates an epic in its place, or set ${EPIC_SETTING} to a ticket the tracker has`);
  return withEpicRepair(row, epic, { tracker, making });
}

/** `row` with the repair that creates an epic in place of `held`, the key the setting holds now, in the team `tracker` files in, made with `making`; a run with no repairs gets the row alone. */
async function withEpicRepair(row: PluginCheck, held: string | null, { tracker, making }: Readonly<{ tracker: TrackerPreflight; making: Making }>): Promise<PluginCheck> {
  const { repairs, setup } = making;
  return repairs === undefined ? row : epicRepairedRow(row, held, { tracker, repairs, setup });
}

/** {@link withEpicRepair} where there are `repairs`: `row` with the repair that makes an epic in place of `held`, through `setup`, in the team `tracker` files in. Where that team cannot be read, no repair, and the row says why. */
async function epicRepairedRow(row: PluginCheck, held: string | null, { tracker, repairs, setup }: Readonly<{ tracker: TrackerPreflight; repairs: PluginRepairs; setup: TrackerSetup }>): Promise<PluginCheck> {
  try {
    return { ...row, repair: epicRepair(await tracker.filingTeam(), held, { repairs, setup }) };
  } catch (err) {
    return { ...row, detail: `${row.detail}, and the team to make one in could not be read: ${messageOf(err)}` };
  }
}

/** The repair that creates the epic in `team`, through `setup`, or takes the one the team has, and writes its key with `repairs`, unless the setting no longer holds `held`. */
function epicRepair(team: string, held: string | null, { repairs, setup }: Readonly<{ repairs: PluginRepairs; setup: TrackerSetup }>): Repair {
  const creates = `the epic "${DEPENDENCY_EPIC.title}" in Linear team ${team}`;
  return creating(repairs, { creates, andThen: `, unless it has one, and write its key to ${EPIC_SETTING}` }, async () => {
    if (heldEpic(repairs) !== held) return `${EPIC_SETTING} changed since the row was read, so nothing was created`;
    const { key, did } = await epicOf(team, setup);
    return `${did}; ${writeEpicSetting(repairs, key)}`;
  });
}

/** The epic of `team` through `setup`: the open one it has, as another machine's repair leaves it, else a new one, and the words for which. */
async function epicOf(team: string, setup: TrackerSetup): Promise<Readonly<{ key: string; did: string }>> {
  const found = await setup.findEpic(team, DEPENDENCY_EPIC.title);
  if (found !== null) return { key: found.key, did: `team ${team} has the epic "${DEPENDENCY_EPIC.title}" already, ${found.key}` };
  const { key } = await setup.createEpic(team, DEPENDENCY_EPIC);
  return { key, did: `created the epic ${key} in Linear team ${team}` };
}

/** What the host file, read through `repairs`, holds as the epic now, or null: read before an epic is made, so two runs of the repair do not make two. */
function heldEpic(repairs: PluginRepairs): unknown {
  let held: unknown = null;
  repairs.editHostFile((host) => {
    held = (host.tickets as { dependencyEpic?: unknown } | undefined)?.dependencyEpic ?? null;
    return [];
  });
  return held;
}

/** Writes `key` as the epic setting through `repairs` and says so. THROWS naming the key when it cannot, since the epic is there by then. */
function writeEpicSetting(repairs: PluginRepairs, key: string): string {
  try {
    const backup = repairs.editHostFile(() => [{ path: ["tickets", "dependencyEpic"], value: key }]);
    return `wrote ${EPIC_SETTING} as ${key}, and the old host file is kept at ${backup ?? "no backup"}`;
  } catch (err) {
    throw new Error(`the epic is ${key}, but ${EPIC_SETTING} could not be written (${messageOf(err)}): set it to ${key}`);
  }
}

/**
 * Whether the labels leave exactly one candidate for {@link TICKET_MODE_LABEL}: one label of exactly that name, and no other that differs from it only in case or spaces. Two candidates (the team's and the
 * workspace's, or `Ticket mode` beside `ticket mode`) are a choice of which label tickets are filed with, which no command knows (A11-500). PURE.
 *
 * @param labels the label names the team lists
 */
export function oneTicketModeLabel(labels: readonly string[]): boolean {
  const candidates = labels.filter((name) => name.trim().toLowerCase() === TICKET_MODE_LABEL.toLowerCase());
  return candidates.length === 1 && candidates[0] === TICKET_MODE_LABEL;
}
