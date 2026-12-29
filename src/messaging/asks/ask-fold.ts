/** The asks as the ledger's lines add up to them. */
import { ASKS_LIST_KIND, isKeyed, STATUS } from "../ledger/ledger.ts";
import type { KeyedLine, LedgerLine } from "../ledger/ledger.types.ts";
import { AUDIENCE } from "../providers/provider-contract/audience.ts";
import type { Ask, AsksState, AudienceOf, ListChange } from "./ask-fold.types.ts";
import { rowOf } from "./ask-row.ts";

/**
 * The keys of a kind that is no longer sent. A stall was an ask, and nothing will ever send its clear, so a stall still open on an old ledger is not
 * folded as an ask: kept, it would sit in the open-asks list for ever.
 */
const RETIRED_ASK_KEY = /^stall:/;

/**
 * The asks still open, oldest first: the order the chairman met them in.
 * @param state the folded asks
 */
export function openAsks(state: AsksState): Ask[] {
  return state.asks.values().filter((ask) => ask.state === "open").toArray().toSorted((left, right) => left.openedAt - right.openedAt);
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

function isAskLine(line: KeyedLine, audienceOf: AudienceOf): boolean {
  if (RETIRED_ASK_KEY.test(line.key)) return false;
  return (line.audience ?? audienceOf(line.key)) === AUDIENCE.ask;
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

export function firstLineOf(text: string): string {
  return text.split("\n", 1)[0];
}

function resolveEpisode(state: AsksState, line: KeyedLine, outcome: string | null): void {
  const ask = state.asks.get(line.key);
  if (ask !== undefined) Object.assign(ask, { state: "resolved", outcome: outcome ?? line.outcome ?? null });
}

function addMessage(state: AsksState, line: KeyedLine): void {
  const ask = state.asks.get(line.key);
  const hasNothingToRecord = ask === undefined || ask.state !== "open" || line.status !== STATUS.sent || typeof line.providerMessageId !== "string";
  if (hasNothingToRecord) return;
  ask.messages.push({ ref: String(line.providerMessageId), firstLine: firstLineOf(String(line.text ?? line.key)) });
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

function emptyState(): AsksState {
  return { asks: new Map(), episodes: new Map(), list: { messageRef: null, pinnedRef: null, fingerprint: null } };
}
