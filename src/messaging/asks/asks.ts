import { createHash } from "node:crypto";

import { ASKS_LIST_KIND, describeError, isKeyed, STATUS } from "../ledger/ledger.ts";
import type { KeyedLine, LedgerLine } from "../ledger/ledger.types.ts";
import { AUDIENCE } from "../providers/provider-contract.ts";
import type { Ask, AskFieldsOptions, AskKeyOptions, AsksDependencies, AsksEffects, AsksState, AudienceOf, Decision, ListChange,ListEdit, ListRewrite, ListSend, Message, OverflowOptions, RenderListOptions, ResolvedCall, TickEdits, TickedTextOptions } from "./asks.types.ts";

/** The key the pinned list's lines are written under: not a kind of event, so no watcher can ever emit it. */
export const LIST_KEY = "asks:list";
/** The mark a resolved ask's message starts with: the check-mark emoji (U+2705) the chat shows, written by its code point. */
export const TICK = String.fromCodePoint(0x27_05);

const ELLIPSIS = "…";
const OUTCOME_SEPARATOR = " — ";
const MAX_LIST_LINE = 120;
const FINGERPRINT_LENGTH = 16;
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
/** `2026-10-10T09:00`: an ISO time cut at the minute. */
const ISO_MINUTE_END = 16;
/** `<kind>:<repo>#<number>`, as `requestKey` spells it (`sources/requests/request-key.ts`); `asks.test.ts` pins the two together, because this leaf may not import it. */
const ROW_KEY = /^[a-z]+:([^#\s]+)#(\d+)$/;
const NO_OPEN_ASKS = "No open asks.";
/**
 * The keys of a kind that is no longer sent. A stall was an ask, and nothing will ever send its clear, so a stall still open on an old ledger is not
 * folded as an ask: kept, it would sit in the open-asks list for ever.
 */
const RETIRED_ASK_KEY = /^stall:/;

/**
 * The fields an ask's lines carry: the record `foldAsks` reads and the audit checks. Absent for a line that is not an ask's.
 * @param state the asks folded so far
 * @param options the line's key, its kind and its row-less reason
 * @param options.key the key the line is written under
 * @param options.kind the kind of the line
 * @param options.rowLess the reason the key names no row, or null
 */
export function askFields(state: AsksState, { key, kind, rowLess }: AskFieldsOptions): Record<string, unknown> {
  const current = state.asks.get(key);
  const episode = (state.episodes.get(key) ?? 0) + 1;
  const askId = kind === "first" || current === undefined ? `${key}:${episode}` : current.askId;
  return { askId, row: rowOf(key), rowLess: rowOf(key) === null ? rowLess : null };
}

/**
 * Returns `repo#number` for a key that names a row, or null: an incident is the whole org's, not one row's
 * @param key the line's key
 */
export function rowOf(key: string): string | null {
  const match = ROW_KEY.exec(key);
  return match === null ? null : `${match[1]}#${match[2]}`;
}

/**
 * The reason an ask cannot be sent, or null: an ask belongs to a row, or its kind says why it does not.
 * @param options the ask's key and its row-less reason
 * @param options.key the ask's key
 * @param options.rowLess the reason the key names no row, or null
 */
export function refusalFor({ key, rowLess }: AskKeyOptions): string | null {
  if (rowLess !== null || rowOf(key) !== null) return null;
  return `ask not sent: key ${JSON.stringify(key)} names no row and its kind declares no row-less reason, so it could not be ticked or listed against anything`;
}

/**
 * The effects, over an injected provider. `append` is the messenger's ledger writer (it applies the line to the messenger's own fold and to
 * `state` here, through `apply`), and `noteDelivered` tells the hourly cap about the one real message this module ever sends: the list.
 * The list is sent silently and past the rate limiter, because bookkeeping must not ring and a held-back list is a list that lies; a deleted list message is replaced by a fresh one.
 * This module never invents a message the ledger does not hold. A provider that cannot both edit and pin keeps none of this (`kept` is false): its asks are reminded and cleared by message, because an ask that is neither ticked nor listed is only visible through its reminders.
 * @param options the provider, the ledger's history and the injected effects
 * @param options.provider the messaging provider
 * @param options.history the ledger lines folded at start
 * @param options.now the clock, in epoch milliseconds
 * @param options.append writes a ledger line
 * @param options.noteDelivered tells the hourly cap about a sent message
 * @param options.audienceOf says which audience a key's kind addresses
 */
export function createAsks(options: AsksDependencies) {
  const effects = asksEffects(options);
  const { kept, state } = effects;
  return {
    kept,
    state,
    apply: (line: LedgerLine) => applyAskLine(state, line, options.audienceOf),
    tickResolved: (call: ResolvedCall) => didTickResolved(effects, call),
    syncList: () => syncList(effects),
  };
}

function asksEffects({ provider, history, now, append, noteDelivered, audienceOf }: AsksDependencies): AsksEffects {
  const state = foldAsks(history, audienceOf);
  const maxText = provider.capabilities.maxText;
  const isKept = provider.capabilities.edit === true && provider.capabilities.pin === true && provider.capabilities.spoken !== true;
  return { provider, state, kept: isKept, maxText, append, now, noteDelivered };
}

async function syncList(effects: AsksEffects): Promise<Decision[]> {
  if (!effects.kept) return [];
  const open = openAsks(effects.state);
  if (effects.state.list.messageRef === null && open.length === 0) return [];
  const decisions: Decision[] = [];
  const fingerprint = listFingerprint(open);
  if (fingerprint !== effects.state.list.fingerprint) decisions.push(await rewriteList(effects, { open, fingerprint }));
  const { messageRef, pinnedRef } = effects.state.list;
  if (messageRef !== null && pinnedRef !== messageRef) decisions.push(await pinList(effects, messageRef));
  return decisions;
}

async function pinList(effects: AsksEffects, messageRef: string): Promise<Decision> {
  const base = { key: LIST_KEY, kind: ASKS_LIST_KIND, audience: AUDIENCE.ask, providerMessageId: messageRef };
  try {
    await effects.provider.pin?.({ messageRef, audience: AUDIENCE.ask });
    return recordList(effects, { ...base, status: STATUS.pinned }, "list-pinned");
  } catch (error) {
    return recordList(effects, { ...base, status: STATUS.failed, error: describeError(error) }, "list-pin-failed");
  }
}

async function rewriteList(effects: AsksEffects, { open, fingerprint }: ListRewrite): Promise<Decision> {
  const { now, maxText, state } = effects;
  const text = renderList({ open, nowMs: now(), maxText });
  const messageRef = state.list.messageRef;
  if (messageRef === null) return sendList(effects, { text, fingerprint });
  return editList(effects, { messageRef, text, fingerprint });
}

async function editList(effects: AsksEffects, { messageRef, text, fingerprint }: ListEdit): Promise<Decision> {
  const base = { key: LIST_KEY, kind: ASKS_LIST_KIND, audience: AUDIENCE.ask, text, fingerprint, providerMessageId: messageRef };
  try {
    await effects.provider.edit?.({ messageRef, text, audience: AUDIENCE.ask });
    return recordList(effects, { ...base, status: STATUS.edited }, "list-edited");
  } catch (error) {
    effects.append({ ...base, status: STATUS.failed, error: describeError(error) });
    return sendList(effects, { text, fingerprint });
  }
}

async function sendList(effects: AsksEffects, { text, fingerprint }: ListSend): Promise<Decision> {
  const base = { key: LIST_KEY, kind: ASKS_LIST_KIND, audience: AUDIENCE.ask, text, fingerprint };
  try {
    const messageRef = await sendSilently(effects, text);
    return recordList(effects, { ...base, status: STATUS.sent, providerMessageId: messageRef }, "list-sent");
  } catch (error) {
    return recordList(effects, { ...base, status: STATUS.failed, error: describeError(error) }, "list-failed");
  }
}

async function sendSilently({ provider, noteDelivered }: AsksEffects, text: string): Promise<string> {
  const result = await provider.send({ text, silent: true, audience: AUDIENCE.ask });
  if (typeof result?.messageRef !== "string" || result.messageRef === "") throw new Error("provider returned no messageRef");
  noteDelivered();
  return result.messageRef;
}

function recordList({ append }: AsksEffects, line: Record<string, unknown>, action: string): Decision {
  append(line);
  return { key: LIST_KEY, action };
}

/**
 * The resolved ask is recorded as `sent` with `edited`, not a status of its own, because what reads "this key was cleared" (`readEpisodeStart`, the snooze, `measure`) looks for exactly that.
 * Every message of an ask is ticked, not only the latest, because a changed brief is a message of its own and the first would otherwise read as open for ever.
 * @param effects the state and ports the asks close over
 * @param call the key and the outcome of the resolved ask
 * @param call.key the ask's key
 * @param call.outcome how the ask was resolved
 */
async function didTickResolved(effects: AsksEffects, { key, outcome }: ResolvedCall): Promise<boolean> {
  const { state, kept, maxText, append } = effects;
  const ask = state.asks.get(key);
  const isUnusableAsk = !kept || ask === undefined || ask.state !== "open" || ask.messages.length === 0;
  if (isUnusableAsk) return false;
  const shown = (message: Message) => tickedText({ outcome, firstLine: message.firstLine, maxText });
  const record = { key, kind: "cleared", edited: true, audience: AUDIENCE.ask, askId: ask.askId, row: ask.row, outcome };
  if (!await didEditEveryMessage(effects, { messages: ask.messages, shown, record })) return false;
  append({ ...record, status: STATUS.sent, providerMessageId: ask.messages[0].ref, editedRefs: ask.messages.map((message) => message.ref), text: shown(ask.messages[0]) });
  return true;
}

/**
 * Edits every message of the ask, in order. An edit to what already reads so is a success (`unchanged`), so a retry after a partial failure is safe.
 * @param effects the provider and the ledger writer
 * @param effects.provider the messaging provider
 * @param effects.append writes a ledger line
 * @param edits the messages, how each reads, and the line to write on failure
 * @param edits.messages the ask's messages, in the order sent
 * @param edits.shown renders the text a message is edited to
 * @param edits.record the fields of the line written on failure
 */
async function didEditEveryMessage({ provider, append }: AsksEffects, { messages, shown, record }: TickEdits): Promise<boolean> {
  try {
    for (const message of messages) await provider.edit?.({ messageRef: message.ref, text: shown(message), audience: AUDIENCE.ask });
    return true;
  } catch (error) {
    append({ ...record, status: STATUS.failed, error: describeError(error) });
    return false;
  }
}

/**
 * `<TICK> <outcome> — <first line>`, cut to `maxText` at the FIRST LINE: the tick and the outcome are what the edit exists to say.
 * @param options the outcome, the first line and the limit
 * @param options.outcome how the ask was resolved
 * @param options.firstLine the first line of the ask's message
 * @param options.maxText the most characters the message may hold
 */
export function tickedText({ outcome, firstLine, maxText }: TickedTextOptions): string {
  const head = `${TICK} ${fit(outcome, maxText - TICK.length - 1)}`;
  const room = maxText - head.length - OUTCOME_SEPARATOR.length;
  return room > 0 ? `${head}${OUTCOME_SEPARATOR}${fit(firstLine, room)}` : head;
}

function fit(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1))}${ELLIPSIS}`;
}

/**
 * The pinned list. Its header says WHEN it was written, because its ages are only true then (it is rewritten when the set changes, not on a
 * timer). An empty list says so in one line; one too long for `maxText` says how many more there are.
 * @param options the open asks, the time and the limit
 * @param options.open the open asks, oldest first
 * @param options.nowMs the time the list is written, in epoch milliseconds
 * @param options.maxText the most characters the list may hold
 */
export function renderList({ open, nowMs, maxText }: RenderListOptions): string {
  if (open.length === 0) return NO_OPEN_ASKS;
  const asOf = new Date(nowMs).toISOString().slice(0, ISO_MINUTE_END).replace("T", " ");
  const lines = [`Open asks (${open.length}), as of ${asOf}Z:`];
  const listLines = open.map((ask) => listLine(ask, nowMs));
  for (const [index, line] of listLines.entries()) {
    if (isOverflowing([...lines, line], { after: open.length - index - 1, maxText })) return fit([...lines, andMore(open.length - index)].join("\n"), maxText);
    lines.push(line);
  }
  return fit(lines.join("\n"), maxText);
}

function isOverflowing(lines: string[], { after, maxText }: OverflowOptions): boolean {
  const closing = after > 0 ? [andMore(after)] : [];
  return [...lines, ...closing].join("\n").length > maxText;
}

function andMore(count: number): string {
  return `${ELLIPSIS}and ${count} more`;
}

function listLine(ask: Ask, nowMs: number): string {
  const parsed = ask.row === null ? null : /#(\d+)$/.exec(ask.row);
  const name = parsed === null ? ask.key : `#${parsed[1]}`;
  return `• ${name} ${fit(ask.messages[0]?.firstLine ?? ask.key, MAX_LIST_LINE)} (${describeAge(nowMs - ask.openedAt)})`;
}

export function describeAge(ms: number): string {
  if (ms < HOUR_MS) return `${Math.max(0, Math.floor(ms / MINUTE_MS))}m`;
  if (ms < DAY_MS * 2) return `${Math.floor(ms / HOUR_MS)}h`;
  return `${Math.floor(ms / DAY_MS)}d`;
}

/**
 * What the list is about, and nothing that drifts: the age is NOT in it, which is why a quiet tick edits nothing.
 * @param open the open asks
 */
export function listFingerprint(open: Ask[]): string {
  const body = open.map((ask) => `${ask.askId}\n${ask.messages[0]?.firstLine ?? ""}`).join("\n\n");
  return createHash("sha256").update(body).digest("hex").slice(0, FINGERPRINT_LENGTH);
}

/**
 * The asks still open, oldest first: the order the chairman met them in.
 * @param state the folded asks
 */
export function openAsks(state: AsksState): Ask[] {
  return state.asks.values().filter((ask) => ask.state === "open").toArray().toSorted((left, right) => left.openedAt - right.openedAt);
}

/**
 * Applies one ledger line. The same function folds history and follows the lines the messenger writes, so the two cannot disagree.
 * @param state the asks folded so far, changed in place
 * @param line the ledger line to apply
 * @param audienceOf says which audience a key's kind addresses
 */
export function applyAskLine(state: AsksState, line: LedgerLine, audienceOf: AudienceOf): void {
  if (line.direction === "in" || !isKeyed(line)) return;
  if (line.kind === ASKS_LIST_KIND) return applyListLine(state.list, line);
  if (line.kind === "digest" || !isAskLine(line, audienceOf)) return;
  if (line.status === STATUS.withdrawn) return resolveEpisode(state, line, "withdrawn");
  if (line.status !== STATUS.sent && line.status !== STATUS.digested) return;
  if (line.kind === "first") openEpisode(state, line);
  else if (line.kind === "cleared") resolveEpisode(state, line, null);
  else addMessage(state, line);
}

function applyListLine(list: AsksState["list"], line: LedgerLine): void {
  Object.assign(list, listChangedBy(line));
}

/**
 * What `line`, a line of the pinned list, changes on it: a new message starts it over, an edit changes what it says, a pin names the pinned message. PURE.
 * @param line a ledger line of the pinned list
 */
function listChangedBy(line: LedgerLine): ListChange {
  if (line.status === STATUS.sent) return { messageRef: line.providerMessageId ?? null, pinnedRef: null, fingerprint: line.fingerprint ?? null };
  if (line.status === STATUS.edited) return { fingerprint: line.fingerprint ?? null };
  if (line.status === STATUS.pinned) return { pinnedRef: line.providerMessageId ?? null };
  return {};
}

function addMessage(state: AsksState, line: KeyedLine): void {
  const ask = state.asks.get(line.key);
  const hasNothingToRecord = ask === undefined || ask.state !== "open" || line.status !== STATUS.sent || typeof line.providerMessageId !== "string";
  if (hasNothingToRecord) return;
  ask.messages.push({ ref: String(line.providerMessageId), firstLine: firstLineOf(String(line.text ?? line.key)) });
}

export function firstLineOf(text: string): string {
  return text.split("\n", 1)[0];
}

function resolveEpisode(state: AsksState, line: KeyedLine, outcome: string | null): void {
  const ask = state.asks.get(line.key);
  if (ask !== undefined) Object.assign(ask, { state: "resolved", outcome: outcome ?? line.outcome ?? null });
}

/**
 * Every `first` send opens an episode, so a row that is labelled again is a new ask with its own message, and the ticked one stays ticked.
 * @param state the asks folded so far, changed in place
 * @param line the `first` line that opens the episode
 */
function openEpisode(state: AsksState, line: KeyedLine): void {
  const episode = (state.episodes.get(line.key) ?? 0) + 1;
  state.episodes.set(line.key, episode);
  const isTold = line.status === STATUS.sent && typeof line.providerMessageId === "string";
  state.asks.set(line.key, {
    askId: line.askId ?? `${line.key}:${episode}`, key: line.key, row: line.row ?? rowOf(line.key), rowLess: line.rowLess ?? null,
    state: "open", outcome: null, openedAt: Date.parse(line.ts),
    messages: isTold ? [{ ref: String(line.providerMessageId), firstLine: firstLineOf(String(line.text ?? line.key)) }] : [],
  });
}

function isAskLine(line: KeyedLine, audienceOf: AudienceOf): boolean {
  if (RETIRED_ASK_KEY.test(line.key)) return false;
  return (line.audience ?? audienceOf(line.key)) === AUDIENCE.ask;
}

/**
 * A line from before `askId` and `row` existed has neither, so the fold derives them, and an ask sent before that still ticks and lists like a new one.
 * @param lines the ledger lines, oldest first
 * @param audienceOf says which audience a key's kind addresses
 */
export function foldAsks(lines: LedgerLine[], audienceOf: AudienceOf): AsksState {
  const state = emptyState();
  for (const line of lines) applyAskLine(state, line, audienceOf);
  return state;
}

function emptyState(): AsksState {
  return { asks: new Map(), episodes: new Map(), list: { messageRef: null, pinnedRef: null, fingerprint: null } };
}
