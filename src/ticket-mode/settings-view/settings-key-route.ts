// @ts-check
import type { Applies } from "../config-schema/config-schema.ts";
import { type DecisionDeps, recordDecision } from "../decisions/decision-route.ts";
import { badName } from "../pool/pool-answer.ts";
import { WHO_CHARS } from "../decisions/answer-decision.ts";
import { type ChangeShown, describedEntry, type EditFile, type EditOptions, type FileSystem, type Preview, previewEdit, saveEdit, SettingsEditRefusal } from "./settings-edit.ts";
import type { Row, View } from "./settings-view.ts";
import type { RunKnowledge } from "./run-knowledge.ts";

/** What the routes read and write through: the host file, the queue file (which says whether `tickets.max` is in force), the page's view, a stat, and the tracker the decision is recorded in. */
export type SettingsKeyDeps = Readonly<{
  hostPath: string;
  queuePath?: string;
  view: () => Promise<View>;
  exists: (path: string) => boolean;
  decision: DecisionDeps;
  fs?: FileSystem;
  /** The runs on a version that does not know a key being set (HEY-399). Absent, none is named. */
  runKnowledge?: (key: string, value: unknown) => Promise<RunKnowledge>;
}>;

/** One setting as the read answers it: the page's words for its value, masked for a secret, where it comes from, and when a change to it is in force (null for a key the page does not change). */
export type KeyRow = Readonly<{ key: string; file: string; value: string; source: string; state: string; masked: boolean; applies: Applies | null; inForce: string | null; why: string | null }>;

/** What `GET /api/settings/keys` answers: the rows at or under `path` (every row when it names none), and, when none is, up to five keys that share its first segment. */
export type KeysRead = Readonly<{ path: string | null; rows: readonly KeyRow[]; near: readonly string[] }>;

/** What `POST /api/settings/set` answers: the change as previewed, and whether it was written, with its backup and the Decisions heading when it was. */
export type KeySet = Readonly<{ key: string; old: string; new: string; changed: boolean; applies: Applies; inForce: string; dangerous: string | null; written: boolean; ticket: string; heading?: string; backup?: string }> & RunKnowledge;

type Body = Readonly<Record<string, unknown>>;
type Answer = [number, unknown];

/** A key's last segment that names a secret or the path to one, whatever its schema says: a plugin's `key` object holds the path to its key file. */
const SECRET_NAME = /^key$|(keyPath|secretPath|token|secret|password)$/i;
/** The keys only `atomaut plugin` sets, though `plugins: true` would write them: a plugin's block, its `provider` and `enabled`, and anything in the exposure block. */
const PLUGIN_ONLY = /^tickets\.providers\.(?:[A-Za-z]+(?:\.(?:provider|enabled))?|exposure\..+)$/;
/** How many near keys a path that matches nothing is answered with. */
const NEAR = 5;
/** The most characters of the reason a set is recorded with: a Decisions entry's limit. */
const REASON_CHARS = 4_000;
const TICKET_KEY = /^[A-Za-z0-9_-]+$/;
/** The words a secret path's value ends with on the page and in a preview: whether its file exists, from a stat. */
const FILE_WORDS = /\(the file (exists|is missing)\)$/;

const refuse = (status: number, error: string): Answer => [status, { error }];

/** Whether `file` is one a save changes, and so one the schema describes keys of. PURE. */
const isEditFile = (file: string): file is EditFile => file === "host.json" || file === "project.json";

/** Whether `key` of `file` is masked: its name says it is a secret, or its schema marks it one. PURE apart from reading the schema. */
const isMasked = (file: string, key: string): boolean =>
  SECRET_NAME.test(key.slice(key.lastIndexOf(".") + 1)) || (isEditFile(file) && describedEntry(file, key)?.secret !== undefined);

/**
 * What a preview's words of a masked key say: `not set` as they are, any value as {@link maskedSetWords}.
 * @param words the preview's words for the key's value
 * @param exists whether a path names an existing file
 */
const maskedPreviewWords = (words: string, exists: (path: string) => boolean): string => (words === "not set" ? words : maskedSetWords(words, exists));

/**
 * A masked value that is set, in words: whether the file it names exists, from the page's own words or a stat of a path. Never the value.
 * @param words the words the page gives a set value, or a path to a file
 * @param exists whether a path names an existing file
 */
function maskedSetWords(words: string, exists: (path: string) => boolean): string {
  const file = FILE_WORDS.exec(words)?.[1];
  if (file !== undefined) return `set (masked; the file ${file})`;
  if (/^[/~]/.test(words)) return `set (masked; the file ${exists(words) ? "exists" : "is missing"})`;
  return "set (masked)";
}

/** Whether `key` is `path` or sits under it. PURE. */
const atOrUnder = (key: string, path: string): boolean => key === path || key.startsWith(`${path}.`);

/**
 * The Decisions entry of a set: the key, its old and new value in the preview's words (masked for a secret), and the person's reason. PURE.
 * @param request the dotted path of the setting, its value before and the value it is set to, in the preview's words, and the reason the person gave, if any
 */
const decisionText = (request: Readonly<{ key: string; old: string; now: string; reason: string | undefined }>): string =>
  `Set \`${request.key}\` in host.json from \`${request.old}\` to \`${request.now}\`: ${request.reason === undefined || request.reason.trim() === "" ? "no reason given" : request.reason.trim()}`;

/**
 * The edit options of the host file the routes change: `plugins: true`, so a plugin's own setting is written as `atomaut plugin` writes it ({@link PLUGIN_ONLY} keeps what it alone sets). PURE.
 * It is set so that a plugin's own read-only setting, such as the tracker's key object, can be changed too.
 * @param deps the host file and the queue file the routes use
 */
const optionsOf = (deps: SettingsKeyDeps): EditOptions =>
  ({ hostPath: deps.hostPath, plugins: true, ...(deps.queuePath === undefined ? {} : { queuePath: deps.queuePath }), ...(deps.fs === undefined ? {} : { fs: deps.fs }) });

/**
 * The setting routes, or undefined for any other request: `GET /api/settings/keys?path=` reads, `POST /api/settings/set` sets. A malformed or refused set is a 400, a decision that cannot be recorded the decision route's own status.
 * A worker's run is refused both paths (`BOARD_SETTINGS_ROUTE_REFUSAL`), so it never reads or changes the host's settings through the person's key.
 * @param deps the host file, the page's view and the decision's tracker, or undefined when the board has none
 * @param request the request, with its HTTP method, path, parsed JSON body and query string
 * @param request.method the request's HTTP method
 * @param request.path the request's path
 * @param request.body the parsed JSON body of the request
 * @param request.query the request's query string
 */
export async function settingsKeyRoute(deps: SettingsKeyDeps | undefined, request: Readonly<{ method: string; path: string; body: Body; query: URLSearchParams }>): Promise<Answer | undefined> {
  const { method, path, body, query } = request;
  if (deps === undefined) return undefined;
  if (method === "GET" && path === "/api/settings/keys") {
    const named = query.get("path");
    return [200, keysOf(await deps.view(), named === null || named.trim() === "" ? null : named.trim(), deps.exists)];
  }
  if (method === "POST" && path === "/api/settings/set") return setKey(deps, body);
  return undefined;
}

/**
 * `POST /api/settings/set` with `{ key, value, ticket, reason?, who?, confirm? }`: preview, then (with `confirm: true`, for a value that changes) the decision recorded, then the key saved.
 * The preview runs first, so a value the readers refuse (a schema error above all) is refused before anything is recorded or written. `confirm: true` is the person's confirmation of that one key, so a dangerous key is confirmed by the same call that the preview warned of.
 * Only host.json is written here, since a project.json save leaves the project's checkout dirty. A key the page keeps read-only is refused with the page's own sentence.
 * @param deps the host file, the page's view and the decision's tracker
 * @param body the parsed JSON body of the request
 */
async function setKey(deps: SettingsKeyDeps, body: Body): Promise<Answer> {
  const refusal = setRefusal(body);
  if (refusal !== null) return refuse(400, refusal);
  const change = { key: body.key as string, value: body.value };
  const previewed = await previewOrRefusal(deps, change);
  if (typeof previewed === "string") return refuse(400, previewed);
  const shown = answerOf(previewed.changes[0], body.ticket as string, deps.exists);
  const answer = shown.changed ? { ...shown, ...(await deps.runKnowledge?.(change.key, change.value)) } : shown;
  if (body.confirm !== true || !answer.changed) return [200, { ...answer, written: false } satisfies KeySet];
  return recordThenSave({ deps, body, change, base: previewed.base, answer });
}

async function previewOrRefusal(deps: SettingsKeyDeps, change: Readonly<{ key: string; value: unknown }>): Promise<Preview | string> {
  try {
    return await previewEdit(optionsOf(deps), "host.json", [change]);
  } catch (err) {
    if (!(err instanceof SettingsEditRefusal)) throw err;
    return `${err.message}: nothing was written, and no decision was recorded`;
  }
}

/**
 * Why a set request is refused before anything is read, or null. PURE.
 * A plugin's block, its `provider` and `enabled`, and the exposure block are refused here, since choosing or switching a plugin and where the board is served need `atomaut plugin`'s secret and tailnet steps.
 * @param body the parsed JSON body of the set request
 */
function setRefusal(body: Body): string | null {
  if (typeof body.key !== "string" || !/^[A-Za-z0-9_.-]+$/.test(body.key)) return "key must be a dotted path of host.json, such as tickets.providers.tracker.ticketLabel";
  if (body.value === undefined) return `value must be the value ${body.key} is set to: any JSON value; removing a key is the Settings page's`;
  if (typeof body.ticket !== "string" || !TICKET_KEY.test(body.ticket)) return "ticket must be the key of the ticket whose Decisions record the change, such as A11-504";
  const reasonRefused = body.reason !== undefined && (typeof body.reason !== "string" || body.reason.length > REASON_CHARS);
  if (reasonRefused) return `reason must be text of at most ${REASON_CHARS} characters`;
  const whoRefused = body.who !== undefined && (typeof body.who !== "string" || badName(body.who));
  if (whoRefused) return `who is one line of at most ${WHO_CHARS} characters`;
  if (PLUGIN_ONLY.test(body.key)) return `${body.key} is set by atomaut plugin, which takes the plugin's secret and tailnet steps: nothing was written, and no decision was recorded`;
  return null;
}

/**
 * The change as the set answers it and records it: the preview's words, masked for a secret, so a key path is never answered or written into a ticket.
 * @param shown the change as the preview shows it
 * @param ticket the key of the ticket whose Decisions record the change
 * @param exists whether a path names an existing file
 */
function answerOf(shown: ChangeShown, ticket: string, exists: (path: string) => boolean): Omit<KeySet, "written"> {
  const masked = isMasked("host.json", shown.key);
  const old = masked ? maskedPreviewWords(shown.old, exists) : shown.old;
  const now = masked ? maskedPreviewWords(shown.new, exists) : shown.new;
  return { key: shown.key, old, new: now, changed: shown.changed, applies: shown.applies, inForce: shown.inForce, dangerous: shown.dangerous, ticket };
}

/**
 * The decision recorded in the ticket's Decisions, then the change saved against the `base` the preview read; each failure says what was and was not done.
 * The decision is recorded before the save, so no change is made without its record. The save backs the file up to `host.json.bak`, keeps its mode and checks the whole new file again.
 * @param request the host file, the page's view and the decision's tracker, the parsed JSON body of the set request, the key and the value to save, the file's content the preview read, and the change as the set answers it
 */
async function recordThenSave(request: Readonly<{ deps: SettingsKeyDeps; body: Body; change: Readonly<{ key: string; value: unknown }>; base: string; answer: Omit<KeySet, "written"> }>): Promise<Answer> {
  const { deps, body, change, base, answer } = request;
  const decision = { text: decisionText({ key: answer.key, old: answer.old, now: answer.new, reason: body.reason as string | undefined }), ...(typeof body.who === "string" ? { who: body.who } : {}), recordOnly: true as const };
  const [status, written] = await recordDecision(deps.decision, answer.ticket, decision);
  if (status !== 200) return refuse(status, `${(written as { error: string }).error}; host.json was not changed`);
  const { heading } = written as { heading: string };
  return saveAfterDecision({ deps, change, base, answer, heading });
}

async function saveAfterDecision(request: Readonly<{ deps: SettingsKeyDeps; change: Readonly<{ key: string; value: unknown }>; base: string; answer: Omit<KeySet, "written">; heading: string }>): Promise<Answer> {
  const { deps, change, base, answer, heading } = request;
  try {
    const saved = await saveEdit(optionsOf(deps), "host.json", { changes: [change], answer: { base, confirmed: [answer.key] } });
    return [200, { ...answer, written: true, heading, backup: saved.backup } satisfies KeySet];
  } catch (err) {
    if (!(err instanceof SettingsEditRefusal)) throw err;
    return refuse(409, `the decision was recorded in ${answer.ticket}'s Decisions under "${heading}", but host.json was not changed: ${err.message}`);
  }
}

/**
 * The rows of `view` at or under `path`, every row when it is null, and the near keys when none is. PURE apart from the stat of a masked path.
 * The rows are the settings page's view, so a key reads as the page shows it.
 * @param view the settings page's view of the host's keys
 * @param path the dotted path to read, or null for every row
 * @param exists whether a path names an existing file
 */
export function keysOf(view: View, path: string | null, exists: (path: string) => boolean): KeysRead {
  const all = view.groups.flatMap(({ rows }) => rows);
  const rows = (path === null ? all : all.filter(({ key }) => atOrUnder(key, path))).map((row) => keyRowOf(row, exists));
  const first = path?.split(".")[0] ?? "";
  const near = rows.length > 0 || path === null ? [] : all.map(({ key }) => key).filter((key) => key.split(".")[0] === first).slice(0, NEAR);
  return { path, rows, near };
}

/**
 * A row of the view as the read answers it. PURE apart from the stat of a masked path.
 * A secret's row answers only whether it is set and, for a file, whether the file exists: a path to a key never leaves the instance through this route, and a secret's file is stat'ed, never read.
 * @param row the row as the settings page's view gives it
 * @param exists whether a path names an existing file
 */
function keyRowOf(row: Row, exists: (path: string) => boolean): KeyRow {
  const masked = row.secret || isMasked(row.file, row.key);
  const set = row.state === "enabled" || row.state === "disabled";
  const maskedValue = set ? maskedSetWords(row.value, exists) : "not set";
  const entry = row.editable && isEditFile(row.file) ? describedEntry(row.file, row.key) : undefined;
  const applies = entry?.edit.editable === true ? entry.edit.applies : null;
  return { key: row.key, file: row.file, value: masked ? maskedValue : row.value, source: row.source, state: row.state, masked, applies, inForce: row.inForce, why: row.why };
}
