// @ts-check

import { homedir } from "node:os";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { describeError, readLedgerLines } from "../ledger/ledger.ts";
import { defaultLedgerPath } from "../ledger/state.ts";
import type { AskCount, AskEvents, ConversationLine, FilledReading, InWindow, MeasureOptions, MeasureReading, ReadingHost, ReadingWindow } from "./measure.types.ts";
import type { LineWriter } from "../replies/reply-cli.types.ts";

export const EXIT = Object.freeze({ ok: 0, refused: 2 });
const DEFAULT_WINDOW_HOURS = 24;
const MS_PER_HOUR = 3_600_000;
const MS_PER_SECOND = 1000;
const REQUEST_KEY = "request:";
const NOT_SENT = "alert not sent:";

/**
 * @param ts an ISO timestamp from the ledger
 * @returns the instant it names, in milliseconds
 */
const at = (ts: string): number => Date.parse(ts);

/**
 * @param fromMs the earlier instant, in milliseconds
 * @param toMs the later instant, in milliseconds
 * @returns seconds between the two instants to a tenth, because an acknowledgement is usually under one and "0 s" would read as no time at all
 */
const secondsBetween = (fromMs: number, toMs: number): number => Number(((toMs - fromMs) / MS_PER_SECOND).toFixed(1));

/**
 * @param lines the ledger lines
 * @returns the asks the brief rule refused to send, a line each
 */
const refusedAsks = (lines: Record<string, any>[]): Record<string, any>[] => lines.filter((line) => line.status === "invalid" && typeof line.key === "string" && line.key.startsWith(REQUEST_KEY) && String(line.error).startsWith(NOT_SENT));

/**
 * Each is an act the org could not do and the chairman's own session did, which is the number the chairman wants to see fall. A `done` without `--hand-fix` is not one.
 * @param lines the ledger lines
 * @param isInWindow whether an instant falls in the window being read
 * @returns the acts the chairman's session finished by hand, in the window
 */
const handFixesIn = (lines: Record<string, any>[], isInWindow: InWindow): number => lines.filter((line) => line.direction === "queue" && line.op === "done" && line.handFix === true && isInWindow(at(line.ts))).length;

/**
 * @param seconds the seconds to show, or null when there is no time
 * @param verb the word that comes before the seconds, such as "acknowledged"
 * @param none the text to show when there is no time
 * @returns the phrase the report line shows
 */
const after = (seconds: number | null, verb: string, none: string): string => (seconds === null ? none : `${verb} after ${seconds} s`);

/**
 * @param argv the arguments after the script: `--window=<n>h`
 * @param deps what the run reads from and writes to
 * @param deps.home the home directory the ledger is read under
 * @param deps.now the clock, in milliseconds
 * @param deps.out where each reading line is written
 * @param deps.err where a refusal is written
 * @returns the exit code: 0 a reading was printed (an empty window is one), 2 for an argument it cannot read
 */
export function main(argv: string[], { home = homedir(), now = Date.now, out = console.log, err: writeError = console.error }: MeasureOptions = {}): number {
  try {
    return printReading(argv, { home, now, out, err: writeError });
  } catch (error) {
    writeError(`messaging:measure: ${describeError(error)}`);
    return EXIT.refused;
  }
}

/** Prints the reading of the window `argv` asks for, over the ledger under the home of `host`, and returns the exit code. */
function printReading(argv: string[], host: ReadingHost): number {
  const { values } = parseArgs({ args: argv, options: { window: { type: "string" } } });
  const hours = parseWindowHours(values.window);
  if (hours === null) return refuseWindow(values.window, host.err);
  const until = host.now();
  const window = { since: until - hours * MS_PER_HOUR, until };
  const ledger = readLedgerLines(defaultLedgerPath(host.home));
  const lines = formatReport(measure(ledger, window), window);
  for (const line of lines) host.out(line);
  return EXIT.ok;
}

/**
 * Says why the `--window` given as `text` is not one.
 * @param text the `--window` value as it was given, or undefined
 * @param error the function that writes the refusal
 */
function refuseWindow(text: string | undefined, error: LineWriter): number {
  error(`messaging:measure: --window is a whole number of hours and an "h", such as --window=24h, not "${text}"`);
  return EXIT.refused;
}

/**
 * @param text the `--window` value, or undefined when none is given
 * @returns hours, or null for anything but a whole number and `h`
 */
function parseWindowHours(text: string | undefined): number | null {
  if (text === undefined) return DEFAULT_WINDOW_HOURS;
  const match = /^(\d+)h$/.exec(text);
  return match === null || Number(match[1]) === 0 ? null : Number(match[1]);
}

/**
 * It reads the ledger and writes nothing, and it judges nothing: no threshold, no target, no verdict on whether a number is good.
 * An event is counted in the window its own line falls in: an ask sent before the window and cleared inside it is a withdrawal of this window and not a send of it, so a short window can hold more withdrawn than sent.
 * @param lines the whole ledger
 * @param window the window to read
 * @param window.since the window's start, in milliseconds
 * @param window.until the window's end, in milliseconds
 */
export function measure(lines: Record<string, any>[], { since, until }: ReadingWindow): MeasureReading {
  const isInWindow = (instant: number) => instant >= since && instant <= until;
  if (lines.every((line) => !isInWindow(at(line.ts)))) return { empty: true };
  const cycles = askCycles(lines);
  const refused = refusedIn(lines, isInWindow);
  return {
    empty: false,
    messages: conversations(lines).filter((message) => isInWindow(message.receivedAt)),
    asks: { sent: cycles.sent.filter(isInWindow).length, answered: cycles.answered.filter(isInWindow).length, withdrawn: cycles.withdrawn.filter(isInWindow).length, refused },
    handFixes: handFixesIn(lines, isInWindow),
  };
}

function refusedIn(lines: Record<string, any>[], isInWindow: InWindow): Record<string, number> {
  const refused: Record<string, number> = {};
  const candidates = refusedAsks(lines).filter((candidate) => isInWindow(at(candidate.ts)));
  for (const line of candidates) refused[line.error] = (refused[line.error] ?? 0) + 1;
  return refused;
}

/**
 * An answer counts for the ask it was made under and never for a later one, and an answer line with step failed answers nothing.
 * A withdrawn event is a cleared line whose ask saw no answer before it: the label went without the chairman.
 * @param lines every ledger line, in file order
 * @returns the instants of each event, over every ask cycle in the ledger
 */
function askCycles(lines: Record<string, any>[]): AskEvents {
  const events = { sent: [] as number[], answered: [] as number[], withdrawn: [] as number[] };
  const open: Map<string, boolean> = new Map();
  for (const line of lines) countAskLine(line, { open, events });
  return events;
}

/** Adds what the ledger `line` did to the ask it names, in `cycles`: its open asks and the instants of its events. */
function countAskLine(line: Record<string, any>, cycles: AskCount): void {
  const key = line.key ?? line.request;
  if (typeof key !== "string" || !key.startsWith(REQUEST_KEY)) return;
  if (line.direction === "answer" && line.step !== "failed" && cycles.open.get(key) === false) {
    cycles.open.set(key, true);
    cycles.events.answered.push(at(line.ts));
  } else if (line.status === "sent") countSentLine(line, key, cycles);
}

/** A sent `line` of the ask `key`: a first one opens its cycle in `open`, a cleared one closes it, withdrawn in `events` when nothing had answered it. */
function countSentLine(line: Record<string, any>, key: string, { open, events }: AskCount): void {
  if (line.kind === "first") {
    open.set(key, false);
    events.sent.push(at(line.ts));
  } else if (line.kind === "cleared") {
    if (open.get(key) === false) events.withdrawn.push(at(line.ts));
    open.delete(key);
  }
}

/**
 * The time to acknowledge is read from `ackAt` when the line has it. A line written before that field existed has none, so its `ts` stands in for it, which overstates the time: `ts` is written after the queue write and any refusal message.
 * A reply that names nothing (`replyTo` null) answers no message here and is not guessed at, which is why `chairman:reply --to` exists.
 * @param lines every ledger line, in file order (the order they were written)
 * @returns one entry per message `converse` took, whatever the window
 */
function conversations(lines: Record<string, any>[]): ConversationLine[] {
  const receipts = new Map(lines.filter((line) => line.direction === "in" && line.origin === undefined && line.kind === "message").map((line) => [line.updateId, line]));
  return lines.filter((line) => line.direction === "in" && line.origin === "converse" && typeof line.messageRef === "string").map((converse) => conversationOf(converse, lines, receipts));
}

function conversationOf(converse: Record<string, any>, lines: Record<string, any>[], receipts: Map<unknown, Record<string, any>>): ConversationLine {
  const receivedAt = at((receipts.get(converse.updateId) ?? converse).ts);
  const reply = lines.find((line) => line.direction === "reply" && line.status === "replied" && line.replyTo === converse.messageRef && at(line.ts) >= receivedAt);
  return {
    messageRef: converse.messageRef,
    receivedAt,
    acknowledgedAfter: converse.ackRef === null || converse.ackRef === undefined ? null : secondsBetween(receivedAt, at(converse.ackAt ?? converse.ts)),
    answeredAfter: reply === undefined ? null : secondsBetween(receivedAt, at(reply.ts)),
  };
}

/**
 * A window with no lines prints only "no messages in the window": a zero rate over nothing reads as a measurement.
 * @param report the reading `measure` made
 * @param window the window the reading covers
 * @param window.since the window's start, in milliseconds
 * @param window.until the window's end, in milliseconds
 * @returns the lines of the report
 */
export function formatReport(report: MeasureReading, { since, until }: ReadingWindow): string[] {
  if (report.empty) return ["no messages in the window"];
  const { messages, asks, handFixes } = report;
  return [
    `window ${new Date(since).toISOString()} .. ${new Date(until).toISOString()}`,
    `messages from the chairman: ${messages.length}`,
    ...messages.map(messageLine),
    ...askLines(asks),
    `hand-fixes by the chairman's session: ${handFixes}`,
  ];
}

function messageLine({ messageRef, receivedAt, acknowledgedAfter, answeredAfter }: ConversationLine): string {
  return `  message ${messageRef} received ${new Date(receivedAt).toISOString()}: ${after(acknowledgedAfter, "acknowledged", "not acknowledged")}; ${after(answeredAfter, "answered", "unanswered")}`;
}

function askLines(asks: FilledReading["asks"]): string[] {
  const refusedTotal = Object.values(asks.refused).reduce((sum, count) => sum + count, 0);
  return [
    `asks sent: ${asks.sent}`,
    `asks answered by the chairman: ${asks.answered}`,
    `asks withdrawn (cleared with no answer before it): ${asks.withdrawn}`,
    `asks refused by the brief rule: ${refusedTotal}`,
    ...Object.entries(asks.refused).map(([reason, count]) => `  ${count} x ${reason}`),
  ];
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
