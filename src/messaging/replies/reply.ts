
import { attemptAsync } from "../../lib/attempt.ts";
import { describeError } from "../ledger/ledger.ts";
import type { Readers } from "../placeholders.ts";
import { MASK, parsePlaceholders, readPlaceholders, renderSegments } from "../placeholders.ts";
import { spokenForm } from "../answers/spoken.ts";

const DEFAULT_MAX_TEXT = 4096;
const OPINION_MARKER = /^My read:/m;
const STAMP_FROM = 11;
const STAMP_TO = 16;
const STATE_WORDS = /\b(?:merged|closed|green|red|passing|passed|failed|failing|done|approved)\b/gi;
/** "one" is left out: it is half of English ("no one", "this one"), and a refusal that fires on it teaches the writer to hide under `My read:`. */
const NUMBER_WORDS = /\b(?:zero|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|dozen|hundred|thousand)\b/gi;

const ROW_REFERENCE = /#([1-9]\d*)/g;
/** Bounds the reads a refused text can cause: a reply naming more rows than this is not a reply about a row. */
const MAX_ROWS_READ = 5;

/**
 * What the readers returned for a `#N` the writer typed: which placeholder kind reads it (`issue` or `pr`) and its state, or why neither could.
 */
type RowReading = { kind: "issue" | "pr"; number: string; state: string } | { error: string };

/**
 * `{{issue:3542.state}}`
 * @param row the row's placeholder kind and number
 * @param row.kind the kind that reads it, `issue` or `pr`
 * @param row.number the row's number, as written
 * @param field the value the placeholder reads, `number` or `state`
 */
const placeholderFor = ({ kind, number }: { kind: string; number: string; }, field: "number" | "state"): string => `{{${kind}:${number}.${field}}}`;

/**
 * What to write for `match` (`#3542`), with the row's own kind and value in it.
 * @param match the reference as the writer typed it, such as `#3542`
 * @param rows what the readers returned for each `#N`, by its digits
 */
function numberFix(match: string, rows: Map<string, RowReading>): string {
  const row = rows.get(match.slice(1));
  if (row === undefined) return "write #{{pr:N.number}} or #{{issue:N.number}}";
  if ("error" in row) return `${row.error}, so there is nothing to write for it`;
  return `write #${placeholderFor(row, "number")}; it is ${row.kind === "pr" ? "a pull request" : "a row"} and reads "${row.state}" now`;
}

/**
 * What to write, once the text is about exactly one row that was read.
 * @param word the state word the writer used
 * @param rows what the readers returned for each `#N`, by its digits
 */
function stateFix(word: string, rows: Map<string, RowReading>): string {
  const row = soleRow(rows);
  if (row === undefined) return "a state is {{pr:N.state}}, {{issue:N.state}}, {{run:ID.conclusion}} or {{unit:NAME.state}}";
  const state = placeholderFor(row, "state");
  return row.state.toLowerCase() === word.toLowerCase()
    ? `write ${state}; #${row.number} reads "${row.state}" now`
    : `the reader returned "${row.state}" for #${row.number}, not "${word}", so "${word}" cannot be stated; ${state} says what it is`;
}

/**
 * The one row the text is about, when it is about exactly one that was read.
 * @param rows what the readers returned for each `#N`, by its digits
 */
function soleRow(rows: Map<string, RowReading>): Extract<RowReading, { kind: string; }> | undefined {
  const [only] = rows.size === 1 ? rows.values() : [];
  return only !== undefined && "kind" in only ? only : undefined;
}

/**
 * Checked IN THIS ORDER: a number reference is masked before the digit rule runs, so `#2881` is one problem and not two. A digit run preceded by a letter
 * is part of a name (`a11ign`, `W3C`) and is not a count. `rows` is what the readers returned for each `#N`, so a reason can name the placeholder with its value.
 * The heuristics are a net, not a proof: a claim such as "the second row" or "all of them" carries no digit and no state word, so the free-text check cannot see it.
 */
const FREE_TEXT_RULES: { pattern: RegExp; reason: (match: string, rows: Map<string, RowReading>) => string; }[] = [
  { pattern: /#\d+/g, reason: (match, rows) => `"${match}" is a row or pull request number outside a placeholder (${numberFix(match, rows)})` },
  { pattern: /(?<![A-Za-z\d])\d+/g, reason: (match) => `"${match}" is a number outside a placeholder (a count of ready rows is {{ready.count}}, of open rows {{open.count}}, an age is {{last-merge.age}}; a figure with no placeholder is left out of the facts, or said under \`My read:\` as an opinion)` },
  { pattern: NUMBER_WORDS, reason: (match) => `"${match}" is a count in words outside a placeholder` },
  { pattern: STATE_WORDS, reason: (match, rows) => `"${match}" is a state word outside a placeholder (${stateFix(match, rows)})` },
];

/**
 * The rules a SPOKEN reply is held to: a row or pull request number still comes from a placeholder, and the spoken brief says not to read one out at all. Counts, numbers in words
 * and state words are not refused: what the liaison speaks of is mostly outside the board (a Linear ticket, a log, a web page), where no placeholder can carry the figure, and each
 * refusal cost the person a silent rewrite (seen 2026-12-17: five in eight minutes, one of them 40 s).
 */
const SPOKEN_FREE_TEXT_RULES = FREE_TEXT_RULES.slice(0, 1);

/** `placeholder` is the one as written; null for a problem in the free text. */
type Problem = { placeholder: string | null; reason: string };

export type Prepared = { outcome: "refused"; problems: Problem[]; sendable?: string; corrected?: string }
  | { outcome: "checked"; text: string; values: Record<string, string>; at: number };

/**
 * The field only when there is one, so a refusal without it is the shape it always had.
 * @param corrected the corrected text, when there is one
 */
const withCorrection = (corrected: string | undefined): { corrected?: string; } => (corrected === undefined ? {} : { corrected });

/**
 * `send` is the provider's, the ONE way out; `readers` re-read every fact (`createGhReaders` is the real set). `spoken` is the provider's capability of that name.
 * A claim about the organisation can only arrive as a placeholder, re-read at send time, so the chairman reads a fact as of a minute, never an agent's memory of it.
 * Its direction is `reply`, which the core's hourly cap and reminders do not count, so a conversation the chairman started never pushes a notification into the digest.
 * @param input the reply's provider, ledger, readers and options
 * @param input.send the provider's way out: sends one message and returns its ref
 * @param input.ledger where each reply is recorded
 * @param input.ledger.append writes one entry for the reply and returns it
 * @param input.readers re-reads each fact
 * @param input.now the clock, in milliseconds
 * @param input.maxText the longest reply the provider carries
 * @param input.spoken whether the provider speaks the reply
 */
export function createReply({ send, ledger, readers, now = Date.now, maxText = DEFAULT_MAX_TEXT, spoken = false }: {
        send: (message: { text: string; replyTo?: string; }) => Promise<{ messageRef: string; interrupted?: boolean; }>;
        ledger: { append: (entry: Record<string, unknown>) => Record<string, any>; };
        readers: Readers; now?: () => number; maxText?: number; spoken?: boolean;
    }) {
  const plan = { send, ledger, readers, now, maxText, spoken };
  return {
    send: (text: string, { replyTo }: { replyTo?: string; } = {}): Promise<SendOutcome> => sendReply(plan, text, { replyTo }),
  };
}

type SendOutcome = { outcome: "sent"; messageRef: string; text: string; values: Record<string, string>; } |
  { outcome: "refused"; problems: Problem[]; sendable?: string; corrected?: string; } | { outcome: "failed"; error: string; };

type ReplyPlan = { send: Parameters<typeof createReply>[0]["send"]; ledger: Parameters<typeof createReply>[0]["ledger"]; readers: Readers; now: () => number; maxText: number; spoken: boolean; };

async function sendReply(plan: ReplyPlan, text: string, { replyTo }: { replyTo?: string; }): Promise<SendOutcome> {
  const prepared = await prepareReply(text, { readers: plan.readers, now: plan.now, maxText: plan.maxText, spoken: plan.spoken });
  if (prepared.outcome === "refused") return prepared;
  const line = { direction: "reply", replyTo: replyTo ?? null, asOf: new Date(prepared.at).toISOString(), values: prepared.values, text: prepared.text, ...(plan.spoken ? { spoken: plan.spoken } : {}) };
  const delivery = await deliver(plan.send, { text: prepared.text, replyTo });
  if ("error" in delivery) {
    plan.ledger.append({ ...line, status: "failed", providerMessageId: null, error: delivery.error });
    return { outcome: "failed", error: delivery.error };
  }
  plan.ledger.append({ ...line, status: "replied", providerMessageId: delivery.messageRef, error: null, ...(delivery.interrupted ? { interrupted: true } : {}) });
  return { outcome: "sent", messageRef: delivery.messageRef, text: prepared.text, values: prepared.values };
}

/**
 * Hands `message` to `send`: its ref, or why it did not go. The ledger is not written here, on purpose: a ledger that cannot be written throws to the caller, and must not be
 * recorded as a send that failed.
 */
async function deliver(send: Parameters<typeof createReply>[0]["send"], message: { text: string; replyTo?: string; }): Promise<{ messageRef: string; interrupted: boolean; } | { error: string; }> {
  const sent = await attemptAsync(() => resultOf(send, message));
  return sent.ok ? sent.value : { error: describeError(sent.error) };
}

/** What `send` said of `message`: its ref, and whether an interrupt cut it short. @throws {Error} when it gave no ref */
async function resultOf(send: Parameters<typeof createReply>[0]["send"], message: { text: string; replyTo?: string; }): Promise<{ messageRef: string; interrupted: boolean; }> {
  const { messageRef, interrupted } = await send(message);
  if (typeof messageRef !== "string" || messageRef === "") throw new Error("provider returned no messageRef");
  return { messageRef, interrupted: interrupted === true };
}

/**
 * Checks `text` and reads its placeholders; sends nothing. A refusal is a value, never a throw: it is an ordinary result of an agent writing a reply.
 * With `spoken`, what would be sent is the spoken form, with no URL and no `as of` line; `maxText` is then what keeps it short, and the writer shortens,
 * since a cut fact is a wrong fact. A failed read refuses the send, and the `sendable` form tells the chairman what could not be checked.
 * @param text the reply as the writer wrote it
 * @param input the reader, clock and limits
 * @param input.readers re-reads the facts the placeholders name
 * @param input.now the clock, in milliseconds
 * @param input.maxText the longest text that can be sent
 * @param input.spoken whether the text is spoken, with no URL and no `as of` line
 */
export async function prepareReply(text: string, { readers, now, maxText = DEFAULT_MAX_TEXT, spoken = false }: { readers: Readers; now: () => number; maxText?: number; spoken?: boolean; }): Promise<Prepared> {
  if (typeof text !== "string" || text.trim() === "") return { outcome: "refused", problems: [{ placeholder: null, reason: "the reply is empty" }] };
  const { facts, opinion } = splitOpinion(text);
  const [stated, opined] = [parsePlaceholders(facts), parsePlaceholders(opinion)];
  const rows = await readReferencedRows(stated.masked, readers);
  const rules = spoken ? SPOKEN_FREE_TEXT_RULES : FREE_TEXT_RULES;
  const problems = [...stated.problems, ...opined.problems, ...freeTextProblems(stated.masked, { rows, rules })];
  if (problems.length > 0) return { outcome: "refused", problems, ...withCorrection(correctionOf({ facts, opinion }, stated, { rows, rules })) };

  const { values, failures, at } = await readPlaceholders([...stated.placeholders, ...opined.placeholders], { readers, now });
  if (failures.length > 0) return { outcome: "refused", problems: failures, sendable: couldNotCheck(failures.map((failure) => failure.placeholder)) };
  return checkedReply({ stated, opined, values, at, spoken, maxText });
}

function checkedReply({ stated, opined, values, at, spoken, maxText }: { stated: ReturnType<typeof parsePlaceholders>; opined: ReturnType<typeof parsePlaceholders>; values: Map<string, string>; at: number; spoken: boolean; maxText: number; }): Prepared {
  const body = `${renderSegments(stated.segments, values)}${renderSegments(opined.segments, values)}`.trimEnd();
  const sent = spoken ? spokenForm(body) : `${body}\n\nas of ${clockOf(at)}`;
  const unsendable = unsendableReason(sent, { maxText, spoken });
  if (unsendable !== null) return { outcome: "refused", problems: [{ placeholder: null, reason: unsendable }] };
  return { outcome: "checked", text: sent, values: Object.fromEntries(values), at };
}

/** Why the finished text `sent` cannot go, `spoken` or written and at most `maxText` long, or null when it can. */
function unsendableReason(sent: string, { maxText, spoken }: { maxText: number; spoken: boolean; }): string | null {
  if (sent === "") return "the reply has nothing to say aloud once its links and time stamps are taken out";
  if (sent.length <= maxText) return null;
  const limit = spoken ? "a spoken reply may be, so shorten it" : "the provider carries";
  return `the reply is ${sent.length} characters once the facts are in, over the ${maxText} ${limit}`;
}

/**
 * Each `#N` in the free text `masked`, by its digits.
 * @param masked the free text, with each placeholder replaced by `MASK`
 * @param readers the readers the rows are read with
 */
async function readReferencedRows(masked: string, readers: Readers): Promise<Map<string, RowReading>> {
  const numbers = [...new Set([...masked.matchAll(ROW_REFERENCE)].map((found) => found[1]))].slice(0, MAX_ROWS_READ);
  const readings = await Promise.all(numbers.map((number) => readRow(number, readers)));
  return new Map(numbers.map((number, at) => [number, readings[at]]));
}

/**
 * `number` is the digits as written.
 * @param number the digits of the `#N`, without the `#`
 * @param readers the readers the row is read with
 */
async function readRow(number: string, readers: Readers): Promise<RowReading> {
  const [issue, pr] = await Promise.allSettled([readers.issue(Number(number)), readers.pr(Number(number))]);
  if (issue.status === "fulfilled" && typeof issue.value?.state === "string" && issue.value.state !== "") return { kind: "issue", number, state: issue.value.state };
  if (pr.status === "fulfilled" && typeof pr.value?.state === "string" && pr.value.state !== "") return { kind: "pr", number, state: pr.value.state };
  const why = [issue, pr].map((read) => (read.status === "rejected" ? describeError(read.reason) : "it answered with no state")).join("; ");
  return { error: `neither a row nor a pull request #${number} could be read (${why})` };
}

/** Each claim-shaped word that `rules` refuse, once; `masked` is the free text, each placeholder already replaced by `MASK`, and `rows` what was read for each `#N`. */
function freeTextProblems(masked: string, { rows, rules }: { rows: Map<string, RowReading>; rules: typeof FREE_TEXT_RULES; }): Problem[] {
  const problems: Problem[] = [];
  let rest = masked;
  for (const { pattern, reason } of rules) {
    rest = rest.replace(pattern, (match) => {
      const problem = { placeholder: null, reason: reason(match, rows) };
      if (problems.every((seen) => seen.reason !== problem.reason)) problems.push(problem);
      return MASK;
    });
  }
  return problems;
}

/**
 * The text with the readers' values in, only when THAT text passes the same check; undefined when the writer has more to mend than this.
 * @param parts the writer's text, split at its `My read:` line
 * @param parts.facts the text before that line
 * @param parts.opinion the line and the text after it
 * @param stated the placeholders parsed from the facts
 * @param checks what the readers returned, and the rules the text must pass
 * @param checks.rows what the readers returned for each `#N`
 * @param checks.rules the free-text rules the corrected text must pass
 */
function correctionOf({ facts, opinion }: { facts: string; opinion: string; }, stated: ReturnType<typeof parsePlaceholders>, { rows, rules }: { rows: Map<string, RowReading>; rules: typeof FREE_TEXT_RULES; }): string | undefined {
  const corrected = correctedFacts(stated.segments, rows);
  if (rows.size === 0 || corrected === facts) return undefined;
  const again = parsePlaceholders(corrected);
  const isStands = again.problems.length === 0 && freeTextProblems(again.masked, { rows, rules }).length === 0;
  return isStands ? `${corrected}${opinion}` : undefined;
}

/**
 * The writer's own words with each `#N` the readers confirmed written as its placeholder, and each state word that equals what the sole row reads (a state
 * the reader did NOT return is left as written, so it is still refused). Text inside a placeholder is copied as it was.
 * @param segments the text split into plain words and placeholders
 * @param rows what the readers returned for each `#N`, by its digits
 */
function correctedFacts(segments: ReturnType<typeof parsePlaceholders>["segments"], rows: Map<string, RowReading>): string {
  const only = soleRow(rows);
  const fixWords = (words: string) => words
    .replaceAll(ROW_REFERENCE, (match, number) => {
      const row = rows.get(number);
      return row !== undefined && "kind" in row ? `#${placeholderFor(row, "number")}` : match;
    })
    .replaceAll(STATE_WORDS, (word) => (only !== undefined && only.state.toLowerCase() === word.toLowerCase() ? placeholderFor(only, "state") : word));
  return segments.map((segment) => (typeof segment === "string" ? fixWords(segment) : segment.raw)).join("");
}

/**
 * The text before the first `My read:` line, and from it to the end. Opinion under that line is the one door the free-text check leaves open on purpose, and placeholders in it still resolve and still refuse on a failed read.
 * @param text the reply as the writer wrote it
 */
function splitOpinion(text: string): { facts: string; opinion: string; } {
  const at = text.search(OPINION_MARKER);
  return at === -1 ? { facts: text, opinion: "" } : { facts: text.slice(0, at), opinion: text.slice(at) };
}

/**
 * "14:05Z"
 * @param at the time, in milliseconds
 */
function clockOf(at: number): string {
  return `${new Date(at).toISOString().slice(STAMP_FROM, STAMP_TO)}Z`;
}

/**
 * The refusal for a failed read, in words the chairman can be sent: it names what could not be checked and states nothing about it.
 * `placeholders` are as written, `{{pr:2881.state}}`.
 */
function couldNotCheck(placeholders: string[]): string {
  return `Could not check, so not stated: ${placeholders.map((raw) => `{{unchecked:${raw.slice(2, -2)}}}`).join(", ")}.`;
}
